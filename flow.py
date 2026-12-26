"""Inspect, review and edit Flow Designer projects locally. See docs/automation.md."""

import argparse
import json
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from flow_edits import apply_edits, changes
from flow_read import describe, issues, outline
from project import (
    Invalid,
    decode,
    encode,
    export_project,
    import_project,
    new_project,
    require,
)


def request(port, route, data=None):
    url = f"http://127.0.0.1:{port}/api/{route}"
    try:
        with urlopen(
            Request(
                url,
                data=None if data is None else encode(data),
                headers={"Content-Type": "application/json"},
            ),
            timeout=30,
        ) as response:
            return decode(response.read())
    except HTTPError as exc:
        raise Invalid(decode(exc.read())["error"]) from exc


def write(path, project, original=None):
    data = export_project(project)
    if original is None:
        with path.open("xb") as f:
            f.write(data)
        return
    with NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(data)
            f.close()
            require(
                path.read_bytes() == original,
                "The input file changed. Preview it again.",
            )
            tmp.chmod(path.stat().st_mode)
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    for cmd, help_text in [
        ("read", "Print an outline or get project JSON"),
        ("new", "Create an empty project in the workspace or a new file"),
        ("validate", "Check the archive, structure, references and reachability"),
        ("preview", "Show the effects of a JSON batch without saving"),
        ("propose", "Stage a batch for API clients without applying"),
        ("apply", "Commit a batch in one revision or write a .flow archive"),
        ("layout", "Preview automatic layout of one or all flows"),
    ]:
        p = commands.add_parser(cmd, help=help_text, description=help_text)
        p.add_argument("--port", type=int, default=8765)
        p.add_argument("--json", action="store_true", help="Emit structured output")
        if cmd != "propose":
            p.add_argument(
                "--file",
                type=Path,
                help="Use a .flow file instead of the local workspace",
            )
        if cmd == "new":
            p.add_argument("name")
            continue
        p.add_argument(
            "--id", type=int, help="Workspace project ID (default active for reads)"
        )
        p.add_argument(
            "--revision",
            type=int,
            help="Expected revision, required with --id for live writes",
        )
        if cmd in ("read", "layout"):
            p.add_argument("--flow", help="Limit to a flow ID")
        if cmd == "read":
            p.add_argument(
                "--details",
                action="store_true",
                help="Include descriptions in the outline",
            )
        if cmd == "validate":
            p.add_argument(
                "--strict", action="store_true", help="Exit 1 for design warnings"
            )
        if cmd in ("preview", "apply", "propose"):
            p.add_argument("batch", help="JSON operation array file, or - for stdin")
        if cmd == "layout":
            mode = p.add_mutually_exclusive_group()
            mode.add_argument("--apply", action="store_true")
            mode.add_argument("--propose", action="store_true")
        if cmd in ("apply", "layout"):
            out = p.add_mutually_exclusive_group()
            out.add_argument("-o", "--output", type=Path, help="Write a new .flow file")
            out.add_argument(
                "--in-place", action="store_true", help="Replace the input .flow file"
            )
    return cli


def run(args):
    cmd = args.command
    path = getattr(args, "file", None)

    def show(result, text):
        print(json.dumps(result, ensure_ascii=False, indent=2) if args.json else text)

    if cmd == "new":
        if path:
            project = new_project(args.name)
            write(path, project)
            show({"file": str(path)}, f"Created {path}")
        else:
            result = request(args.port, "new", {"name": args.name})
            show(
                {"id": result["id"], "revision": result["revision"]},
                f"Created project {result['id']} at revision {result['revision']}",
            )
        return 0
    require(
        not path or (args.id is None and args.revision is None),
        "Use either --file or workspace options.",
    )
    action = cmd
    if cmd == "layout":
        action = "apply" if args.apply else "propose" if args.propose else "preview"
    if cmd in ("layout", "apply"):
        require(
            not (args.output or args.in_place) or (path and action == "apply"),
            "File output requires --file and an apply action.",
        )
        require(
            not path or action != "apply" or args.output or args.in_place,
            "Choose -o NEW.flow or --in-place.",
        )
    if action in ("apply", "propose") and not path:
        require(
            args.id is not None and args.revision is not None,
            "Use read first, then specify both --id and --revision.",
        )
    require(not path or action != "propose", "Proposals require a workspace project.")
    if path:
        raw = path.read_bytes()
        project = import_project(raw)
        key = {}
        heading = str(path)
    elif action in ("read", "validate") or args.id is None or args.revision is None:
        result = (
            request(args.port, "workspace")
            if args.id is None
            else request(args.port, "read", {"id": args.id})
        )
        key = {k: result[k] for k in ("id", "revision")}
        require(
            args.revision is None or args.revision == key["revision"],
            "Project changed. Read it again.",
        )
        project = result["project"]
    else:
        key = {"id": args.id, "revision": args.revision}
    if not path:
        heading = f"Project {key['id']} · revision {key['revision']}"
    if cmd == "read":
        text = outline(project, args.flow, args.details)
        body = (
            {"project": project}
            if args.flow is None
            else {"flow": next(f for f in project["flows"] if f["id"] == args.flow)}
        )
        show({**key, **body}, heading + "\n" + text)
        return 0
    if cmd == "validate":
        warnings = issues(project)
        show(
            {**key, "valid": True, "issues": warnings},
            "\n".join([heading, "Valid structure", *warnings]),
        )
        return int(args.strict and bool(warnings))
    if cmd == "layout":
        operations = [
            {"op": "layout", **({"flow": args.flow} if args.flow is not None else {})}
        ]
    else:
        operations = decode(
            sys.stdin.buffer.read()
            if args.batch == "-"
            else Path(args.batch).read_bytes()
        )
    if path:
        edited = apply_edits(project, operations)
        result = {"changes": changes(project, edited), "issues": issues(edited)}
        if action == "apply":
            destination = args.output or path
            write(destination, edited, raw if args.in_place else None)
            result["file"] = str(destination)
            heading = f"Saved {destination}"
    else:
        route = "patch" if action == "apply" else action
        result = request(args.port, route, {**key, "operations": operations})
        result.pop("project", None)
        heading = f"Project {result['id']} · revision {result['revision']}"
    status = {
        "apply": "Applied",
        "preview": "Preview only",
        "propose": "Staged for API clients",
    }[action]
    show(
        result,
        "\n".join(
            [
                heading,
                f"{status} · {len(result['changes'])} changes",
                *describe(result["changes"]),
                *result["issues"],
            ]
        ),
    )
    return 0


if __name__ == "__main__":
    args = parser().parse_args()
    try:
        sys.exit(run(args))
    except (OSError, Invalid, ValueError) as exc:
        print(
            json.dumps({"error": str(exc)}) if args.json else f"Error: {exc}",
            file=sys.stderr,
        )
        sys.exit(2)
