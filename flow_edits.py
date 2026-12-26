"""Shared, offline-capable edit engine. A batch either validates in full or fails."""

from collections import defaultdict
from copy import deepcopy

from flow_layout import arrange, boundaries
from project import Invalid, identifier, index, require, validate

DETAILS = "name description icon"
ARROW = "source target label description"


def fresh(used, prefix):
    key = prefix
    i = 0
    while key in used:
        i += 1
        key = f"{prefix}-{i}"
    used.add(key)
    return key


def terminals(f):
    """Upgrade legacy flows with repeatable IDs. Return whether endpoints were added."""
    if any(b.get("kind") == "entry" for b in f["blocks"]):
        return False
    used = set(index(f["blocks"]))
    entry, end = fresh(used, "entry"), fresh(used, "end")
    f["blocks"].insert(0, {"id": entry, "kind": "entry", "x": -260, "y": 0})
    f["blocks"].append({"id": end, "kind": "end", "x": 260, "y": 0})
    if f["entry"]:
        f["arrows"].append(
            {
                "id": fresh(set(index(f["arrows"])), "start"),
                "source": entry,
                "target": f["entry"],
                "label": "",
            }
        )
    f["entry"] = entry
    return True


def sync(f):
    """Only implicit exits may be removed when an explicit branch is added."""
    steps = [b["id"] for b in f["blocks"] if "kind" not in b]
    end = next(b["id"] for b in f["blocks"] if b.get("kind") == "end")
    connected = {a["source"] for a in f["arrows"] if not a.get("auto")}
    used = set(index(f["arrows"]))
    arrows = []
    for a in f["arrows"]:
        if a.get("auto") and a["source"] in connected:
            continue
        connected.add(a["source"])
        arrows.append(a)
    if steps and f["entry"] not in connected:
        arrows.append(
            {
                "id": fresh(used, "start"),
                "source": f["entry"],
                "target": steps[0],
                "label": "",
            }
        )
    for key in steps:
        if key not in connected:
            arrows.append(
                {
                    "id": fresh(used, ("exit-" + key)[:60]),
                    "source": key,
                    "target": end,
                    "label": "",
                    "auto": True,
                }
            )
    f["arrows"] = arrows


def fields(data, allowed, required=""):
    missing = set(required.split()) - data.keys()
    unknown = data.keys() - set(allowed.split())
    require(not missing, "Missing fields " + ", ".join(sorted(missing)))
    require(not unknown, "Unexpected fields " + ", ".join(sorted(unknown)))


def apply_edits(original, operations):
    require(
        isinstance(operations, list) and operations,
        "Provide a nonempty array of operations.",
    )
    project = deepcopy(original)
    flows = index(project["flows"])
    # Build per-flow indexes lazily. Adding a long chain should stay linear.
    touched, layouts, reposition = {}, set(), set()
    pending = defaultdict(set)

    def edit(item):
        require(isinstance(item, dict), "Expected an operation object.")
        data = dict(item)
        op = data.pop("op", None)
        require(isinstance(op, str), "Missing operation name.")
        if op == "rename_project":
            fields(data, "name", "name")
            project.update(data)
            return
        if op == "layout" and not data:
            layouts.update(flows)
            return
        fid = identifier(data.pop("flow", None))
        if op == "add_flow":
            fields(data, DETAILS, "name")
            require(fid not in flows, f"Flow {fid} already exists.")
            f = {
                "id": fid,
                "description": "",
                "icon": "workflow",
                "entry": None,
                "blocks": [],
                "arrows": [],
                "view": None,
            }
            f.update(data)
            flows[fid] = f
        require(fid in flows, f"Unknown flow {fid}.")
        f = flows[fid]
        if op == "update_flow":
            fields(data, DETAILS)
            f.update(data)
            return
        if op == "remove_flow":
            fields(data, "")
            require(fid != project["main"], "Cannot remove the main flow.")
            del flows[fid]
            pending.pop(fid, None)
            layouts.discard(fid)
            touched.pop(fid, None)
            return
        if op == "layout":
            fields(data, "")
            layouts.add(fid)
            return
        # Text edits, including conditions, leave automatic endpoints alone.
        if op not in ("update_block", "update_arrow") or data.keys() & {
            "x",
            "y",
            "source",
            "target",
        }:
            reposition.add(fid)
        if fid not in touched:
            if terminals(f):
                reposition.add(fid)
            touched[fid] = {"block": index(f["blocks"]), "arrow": index(f["arrows"])}
        blocks, arrows = touched[fid]["block"], touched[fid]["arrow"]
        if op == "add_flow":
            return
        if op == "set_entry":
            fields(data, "target", "target")
            target = identifier(data["target"])
            existing = next(
                (a for a in arrows.values() if a["source"] == f["entry"]), None
            )
            if existing:
                existing["target"] = target
            else:
                key = fresh(set(arrows), "start")
                arrows[key] = {
                    "id": key,
                    "source": f["entry"],
                    "target": target,
                    "label": "",
                }
            return
        method, _, kind = op.partition("_")
        require(
            method in ("add", "update", "remove") and kind in ("block", "arrow"),
            f"Unknown operation {op}.",
        )
        key = identifier(data.pop("id", None))
        items = touched[fid][kind]
        old = items.get(key)
        if method == "add":
            require(old is None, f"Duplicate {kind} {key}.")
        else:
            require(old is not None, f"Unknown {kind} {key}.")
            require("kind" not in old, "Use set_entry or layout for boundary blocks.")
        if method == "remove":
            fields(data, "")
            if kind == "block":
                pending[fid].discard(key)
                touched[fid]["arrow"] = {
                    aid: a
                    for aid, a in arrows.items()
                    if key not in (a["source"], a["target"])
                }
            else:
                require(
                    not old.get("auto") and old["source"] != f["entry"],
                    "Replace the automatic connection or use set_entry.",
                )
            del items[key]
            return
        require(data, "Provide fields to change.")
        if kind == "arrow":
            fields(data, ARROW, "source target" if old is None else "")
            for field in ("source", "target"):
                if field in data:
                    identifier(data[field])
            if old is None:
                items[key] = {"id": key, "label": "", **data}
            else:
                old.update(data)
                old.pop("auto", None)
        else:
            ref = "ref" in (data if old is None else old)
            fields(
                data,
                ("ref" if ref else DETAILS) + " x y",
                "name" if not ref and old is None else "",
            )
            if old is None:
                require(
                    ("x" in data) == ("y" in data), "Provide both x and y or neither."
                )
                if "x" not in data:
                    pending[fid].add(key)
                defaults = {} if ref else {"icon": "box", "description": ""}
                blocks[key] = {"id": key, "x": 0, "y": 0, **defaults, **data}
            else:
                if "x" in data or "y" in data:
                    pending[fid].discard(key)
                old.update(data)

    for i, item in enumerate(operations, 1):
        try:
            edit(item)
        except Invalid as exc:
            raise Invalid(f"Operation {i}. {exc}") from exc

    project["flows"] = list(flows.values())
    for fid in touched.keys() | layouts:
        f = flows[fid]
        if fid in touched:
            blocks = touched[fid]["block"]
            # New placements belong before End in the keyboard reading order.
            f["blocks"] = sorted(blocks.values(), key=lambda b: b.get("kind") == "end")
            f["arrows"] = list(touched[fid]["arrow"].values())
        else:
            terminals(f)
        sync(f)
    # A removed placement or definition may have been in the navigation trail.
    trail = project["trail"]
    parent = None
    for i, step in enumerate(trail):
        if step["flow"] not in flows:
            del trail[i:]
            break
        if step["via"] and not any(
            b["id"] == step["via"] and b.get("ref") == step["flow"]
            for b in parent["blocks"]
        ):
            step["via"] = None
        parent = flows[step["flow"]]
    if not trail:
        trail.append({"flow": project["main"], "via": None, "view": None})
    validate(project)  # reject malformed coordinates and dangling edges before layout
    for fid in touched.keys() | layouts:
        f = flows[fid]
        new = pending[fid]
        if fid in layouts:
            arrange(f, definitions=flows)
            f["view"] = None
            for step in trail:
                if step["flow"] == fid:
                    step["view"] = None
        elif new:
            arrange(f, new, definitions=flows)
        elif fid in reposition:
            boundaries(f)
    validate(project)
    return project


def changes(before, after):
    """Return the actual effect, including cascaded removals and implicit arrows."""
    result = []

    def compare(fid, kind, key, old, new):
        if old == new:
            return
        action = "added" if old is None else "removed" if new is None else "modified"
        if action == "modified":
            keys = sorted(
                k for k in old.keys() | new.keys() if old.get(k) != new.get(k)
            )
            old, new = ({k: v.get(k) for k in keys} for v in (old, new))
        result.append(
            {
                "flow": fid,
                "kind": kind,
                "id": key,
                "action": action,
                "before": old,
                "after": new,
            }
        )

    def metadata(obj, exclude):
        return {k: v for k, v in obj.items() if k not in exclude} if obj else None

    compare(
        None, "project", None, metadata(before, ["flows"]), metadata(after, ["flows"])
    )
    old, new = index(before["flows"]), index(after["flows"])
    for fid in old | new:
        a, b = old.get(fid), new.get(fid)
        compare(
            fid,
            "flow",
            fid,
            metadata(a, ["blocks", "arrows"]),
            metadata(b, ["blocks", "arrows"]),
        )
        for key in ("blocks", "arrows"):
            left, right = (index(f[key]) if f else {} for f in (a, b))
            for k in left | right:
                compare(fid, key[:-1], k, left.get(k), right.get(k))
    return result
