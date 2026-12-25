"""The portable project model and the version 1 .flow interchange format."""

import io
import json
import math
import re
import zipfile
import zlib

MAX_SIZE = 32 * 1024 * 1024
ICONS = (
    "user",
    "eye",
    "mail",
    "terminal",
    "file-text",
    "database",
    "globe",
    "plug",
    "search",
    "code-xml",
    "calculator",
    "list-checks",
    "split",
    "repeat",
    "hourglass",
    "zap",
    "settings",
    "flag",
    "workflow",
    "power",
    "shield-check",
    "triangle-alert",
    "activity",
    "box",
)
LEGACY_ICONS = ("file-spreadsheet", "layers")
ID = re.compile(r"[a-zA-Z0-9_-]{1,64}")


class Invalid(ValueError):
    pass


def require(condition, message="Invalid project structure."):
    if not condition:
        raise Invalid(message)


def encode(obj):
    return json.dumps(
        obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()


def decode(raw):
    def unique(items):
        obj = dict(items)
        require(len(obj) == len(items), "Duplicate JSON key.")
        return obj

    try:
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        encode(value)  # reject non-finite numbers and lone surrogates
        return value
    except (ValueError, RecursionError) as exc:
        raise Invalid("Invalid JSON.") from exc


def fields(obj, keys):
    require(isinstance(obj, dict) and obj.keys() == set(keys.split()))


def identifier(value):
    require(isinstance(value, str) and ID.fullmatch(value), "Invalid ID.")
    return value


def index(items):
    require(isinstance(items, list))
    result = {}
    for item in items:
        require(isinstance(item, dict))
        key = identifier(item.get("id"))
        require(key not in result, "Duplicate ID.")
        result[key] = item
    return result


def number(value):
    require(type(value) in (int, float) and abs(value) <= 1e9 and math.isfinite(value))


def validate_view(view):
    if view is not None:
        fields(view, "x y zoom")
        for coord in view.values():
            number(coord)
        require(0.05 <= view["zoom"] <= 4)


def named(item):
    name = item["name"]
    require(
        isinstance(name, str) and name.strip() and len(name) <= 200, "Invalid name."
    )


def details(item):
    named(item)
    require(isinstance(item["description"], str))
    require(item["icon"] in ICONS + LEGACY_ICONS, "Unknown icon.")


def validate(project):
    fields(project, "name main flows trail")
    named(project)
    flows = index(project["flows"])
    require(identifier(project["main"]) in flows, "Missing main flow.")
    by_flow = {}
    for fid, flow in flows.items():
        fields(flow, "id name description icon entry blocks arrows view")
        details(flow)
        validate_view(flow["view"])
        blocks = by_flow[fid] = index(flow["blocks"])
        require(
            (not blocks and flow["entry"] is None)
            or identifier(flow["entry"]) in blocks,
            "Invalid entry point.",
        )
        terminals = {}
        for block in blocks.values():
            extra = " expanded" if "expanded" in block else ""
            require(isinstance(block.get("expanded", False), bool))
            if "kind" in block:
                fields(block, "id kind x y" + (" pinned" if "pinned" in block else ""))
                require(isinstance(block.get("pinned", False), bool))
                kind = block["kind"]
                require(kind in ("entry", "end") and kind not in terminals)
                terminals[kind] = block["id"]
            elif "ref" in block:
                fields(block, "id x y ref" + extra)
                require(identifier(block["ref"]) in flows, "Missing flow definition.")
            else:
                fields(block, "id x y name description icon" + extra)
                details(block)
            number(block["x"])
            number(block["y"])
        # Legacy flows designate a regular block as the starting point.
        if terminals:
            require(len(terminals) == 2 and terminals["entry"] == flow["entry"])
        starts = 0
        for arrow in index(flow["arrows"]).values():
            extra = " description" if "description" in arrow else ""
            if "auto" in arrow:
                extra += " auto"
                require(
                    arrow["auto"] is True
                    and arrow.get("target") == terminals.get("end")
                )
            fields(arrow, "id source target label" + extra)
            require(isinstance(arrow.get("description", ""), str))
            require(isinstance(arrow["label"], str))
            for end in ("source", "target"):
                require(identifier(arrow[end]) in blocks, "Missing arrow endpoint.")
            if terminals:
                require(
                    arrow["source"] != terminals["end"],
                    "End cannot have outgoing arrows.",
                )
                require(
                    arrow["target"] != terminals["entry"],
                    "Entry cannot have incoming arrows.",
                )
                if arrow["source"] == terminals["entry"]:
                    require(arrow["target"] != terminals["end"])
                    starts += 1
        if terminals:
            require(starts == int(len(blocks) > 2), "Invalid number of Entry arrows.")
    trail = project["trail"]
    require(isinstance(trail, list) and trail)
    parent = {}
    for step in trail:
        fields(step, "flow via view")
        fid = identifier(step["flow"])
        require(fid in flows)
        if step["via"] is not None:
            require(
                parent.get(identifier(step["via"]), {}).get("ref") == fid,
                "Invalid navigation path.",
            )
        validate_view(step["view"])
        parent = by_flow[fid]
    manifest, records = archive_parts(project)
    require(
        len(manifest) + sum(map(len, records.values())) <= MAX_SIZE,
        "Project exceeds 32 MiB.",
    )


def archive_parts(project):
    manifest = {**project, "version": 1, "flows": [f["id"] for f in project["flows"]]}
    return encode(manifest), {flow["id"]: encode(flow) for flow in project["flows"]}


def export_project(project):
    validate(project)
    manifest, records = archive_parts(project)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("project.json", manifest)
        for fid, record in records.items():
            archive.writestr(f"flows/{fid}/flow.json", record)
    return out.getvalue()


def import_project(data):
    # Read only the expected JSON members in memory. Never extract any paths.
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            names = {item.filename for item in entries}
            require(
                len(entries) == len(names) and "project.json" in names,
                "Expected a .flow archive with a project.json file.",
            )
            require(
                all(i.compress_type in (0, 8) and not i.flag_bits & 1 for i in entries)
            )
            require(
                sum(i.file_size for i in entries) <= MAX_SIZE,
                "Expanded project exceeds 32 MiB.",
            )
            manifest = decode(archive.read("project.json"))
            fields(manifest, "version name main flows trail")
            version = manifest.pop("version")
            require(type(version) is int and version == 1, "Unsupported .flow version.")
            ids = manifest.pop("flows")
            require(isinstance(ids, list) and len(ids) == len(names) - 1)
            files = [f"flows/{identifier(fid)}/flow.json" for fid in ids]
            require(names == {"project.json", *files}, "Unexpected or missing files.")
            flows = []
            for fid, path in zip(ids, files):
                flow = decode(archive.read(path))
                require(isinstance(flow, dict) and flow.get("id") == fid)
                flows.append(flow)
            project = {**manifest, "flows": flows}
            validate(project)
            return project
    except Invalid:
        raise
    except (
        zipfile.BadZipFile,
        ValueError,
        OSError,
        EOFError,
        NotImplementedError,
        RuntimeError,
        zlib.error,
    ) as exc:
        raise Invalid("Could not read this .flow archive.") from exc


def new_project(name):
    project = {
        "name": name,
        "main": "main",
        "trail": [{"flow": "main", "via": None, "view": None}],
        "flows": [
            {
                "id": "main",
                "name": "Main flow",
                "description": "",
                "icon": "workflow",
                "entry": None,
                "view": None,
                "blocks": [],
                "arrows": [],
            }
        ],
    }
    validate(project)
    return project


def example():
    project = new_project("CSV Processor")
    main = project["flows"][0]
    main.update(
        entry="read",
        blocks=[
            {
                "id": "read",
                "name": "Read command",
                "description": "Read the requested command and file path.",
                "icon": "terminal",
                "x": -350,
                "y": 0,
            },
            {"id": "previewCsv", "ref": "csv", "x": 0, "y": -144},
            {
                "id": "preview",
                "name": "Show preview",
                "description": "Display the first rows in a table.",
                "icon": "eye",
                "x": 350,
                "y": -144,
            },
            {"id": "importCsv", "ref": "csv", "x": 0, "y": 144},
            {
                "id": "save",
                "name": "Save records",
                "description": "Write the validated rows to the database.",
                "icon": "database",
                "x": 350,
                "y": 144,
            },
        ],
        arrows=[
            {"id": "a", "source": "read", "target": "previewCsv", "label": "Preview"},
            {"id": "b", "source": "read", "target": "importCsv", "label": "Import"},
            {
                "id": "c",
                "source": "previewCsv",
                "target": "preview",
                "label": "File is valid",
            },
            {
                "id": "d",
                "source": "importCsv",
                "target": "save",
                "label": "File is valid",
            },
        ],
    )
    project["flows"].append(
        {
            "id": "csv",
            "name": "Read CSV",
            "icon": "file-text",
            "description": "Read and validate the CSV file for either command.",
            "entry": "open",
            "view": None,
            "blocks": [
                {
                    "id": "open",
                    "name": "Open file",
                    "description": "Open the selected CSV file.",
                    "icon": "file-text",
                    "x": -350,
                    "y": 0,
                },
                {
                    "id": "parse",
                    "name": "Parse rows",
                    "description": "Parse each line into fields.",
                    "icon": "code-xml",
                    "x": 0,
                    "y": 0,
                },
                {
                    "id": "check",
                    "name": "Check columns",
                    "description": "Verify all required columns are present.",
                    "icon": "list-checks",
                    "x": 350,
                    "y": 0,
                },
            ],
            "arrows": [
                {
                    "id": "a",
                    "source": "open",
                    "target": "parse",
                    "label": "File opened",
                },
                {
                    "id": "b",
                    "source": "parse",
                    "target": "check",
                    "label": "Rows parsed",
                },
            ],
        }
    )
    return project
