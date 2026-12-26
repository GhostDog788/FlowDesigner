"""Readable outlines and graph diagnostics without traversing references recursively."""

import json
from collections import defaultdict

from .project import index, require


def outline(project, flow=None, details=False):
    flows = index(project["flows"])
    require(flow is None or flow in flows, "Unknown flow.")

    def line(s):
        return " ".join(s.split())

    lines = [f"PROJECT {line(project['name'])}  ·  main [{project['main']}]"]
    for f in flows.values():
        if flow is not None and f["id"] != flow:
            continue
        blocks = index(f["blocks"])

        def title(b):
            if "kind" in b:
                name = b["kind"].title()
            elif "ref" in b:
                name = f"{line(flows[b['ref']]['name'])} @{b['ref']}"
            else:
                name = line(b["name"])
            return f"{name} [{b['id']}]"

        lines.extend(["", f"FLOW {line(f['name'])} [{f['id']}]"])
        if details and f["description"]:
            lines.append(line(f["description"]))
        edges = defaultdict(list)
        for a in f["arrows"]:
            edges[a["source"]].append(a)
        if not blocks:
            lines.append("  (empty)")
        elif "kind" not in blocks[f["entry"]]:
            lines.append("  Entry → " + title(blocks[f["entry"]]))
        for b in blocks.values():
            if b.get("kind") == "end":
                continue
            lines.append("  " + title(b))
            if details and b.get("description"):
                lines.append("    " + line(b["description"]))
            for a in edges[b["id"]]:
                label = line(a["label"])
                note = " (auto)" if a.get("auto") else ""
                lines.append(
                    f"    {label + ' ' if label else ''}→ {title(blocks[a['target']])} [{a['id']}]{note}"
                )
                if details and a.get("description"):
                    lines.append("      " + line(a["description"]))
    return "\n".join(lines)


def reachable(start, graph):
    seen, todo = set(), [start]
    while todo:
        u = todo.pop()
        if u not in seen:
            seen.add(u)
            todo.extend(graph.get(u, ()))
    return seen


def issues(project):
    results = []
    refs = defaultdict(list)
    for f in project["flows"]:
        fid = f["id"]
        edges, reverse = defaultdict(list), defaultdict(list)
        for a in f["arrows"]:
            edges[a["source"]].append(a["target"])
            reverse[a["target"]].append(a["source"])
        reached = reachable(f["entry"], edges)
        end = next((b["id"] for b in f["blocks"] if b.get("kind") == "end"), None)
        exits = reachable(end, reverse)
        if not any("kind" not in b for b in f["blocks"]):
            results.append(f"{fid} · Empty flow")
        for b in f["blocks"]:
            if "kind" in b:
                continue
            key = b["id"]
            if key not in reached:
                results.append(f"{fid}/{key} · Unreachable block")
            if end and key not in exits:
                results.append(f"{fid}/{key} · No path to End")
            if "ref" in b:
                refs[fid].append((b["ref"], key))
            elif not b["description"].strip():
                results.append(f"{fid}/{key} · Missing description")
    used = reachable(
        project["main"], {k: [v for v, _ in pairs] for k, pairs in refs.items()}
    )
    done, active = set(), set()
    for f in project["flows"]:
        fid = f["id"]
        if fid not in used:
            results.append(f"{fid} · Unused flow")
        stack = [(fid, None, None)]
        while stack:
            k, parent, block = stack.pop()
            if parent == "":
                active.remove(k)
                done.add(k)
            elif k in active:
                results.append(f"{parent}/{block} · Recursive reference to {k}")
            elif k not in done:
                active.add(k)
                stack.append((k, "", None))
                stack.extend((v, k, b) for v, b in refs[k])
    return results


def describe(delta):
    def fmt(obj):
        return json.dumps(obj, ensure_ascii=False, sort_keys=True) if obj else ""

    for d in delta:
        symbol = {"added": "+", "removed": "-", "modified": "~"}[d["action"]]
        where = "/".join(filter(None, [d["flow"], d["kind"], d["id"]]))
        text = " → ".join(filter(None, [fmt(d["before"]), fmt(d["after"])]))
        yield f"{symbol} {where}  {text}"
