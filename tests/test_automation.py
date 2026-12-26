"""Exercise the same operation batches offline, via CLI and over loopback HTTP."""

import json
import random
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from itertools import combinations
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from flow_designer.edits import apply_edits, changes
from flow_designer.layout import card_width
from flow_designer.project import (
    Invalid,
    decode,
    encode,
    example,
    export_project,
    import_project,
    new_project,
)
from flow_designer.read import issues, outline
from flow_designer.server import create_server

ROOT = Path(__file__).resolve().parents[1]
LAYOUT = [{"op": "layout"}]


def add(key, **fields):
    return {
        "op": "add_block",
        "flow": "main",
        "id": str(key),
        "name": str(key),
        "description": "Test",
        **fields,
    }


def link(key, u, v):
    return {
        "op": "add_arrow",
        "flow": "main",
        "id": str(key),
        "source": str(u),
        "target": str(v),
    }


BATCH = [
    {"op": "add_flow", "flow": "sub", "name": "Nested"},
    {
        "op": "add_block",
        "flow": "sub",
        "id": "verify",
        "name": "Verify",
        "description": "Nested check",
    },
    add("a", name="שלום"),
    {"op": "add_block", "flow": "main", "id": "b", "ref": "sub"},
    {"op": "add_block", "flow": "main", "id": "c", "ref": "sub"},
    {**link("ab", "a", "b"), "label": "Yes"},
    {**link("ac", "a", "c"), "label": "No"},
]


def block(p, key):
    return next(b for b in p["flows"][0]["blocks"] if b["id"] == key)


class EngineTests(unittest.TestCase):
    def test_roundtrip_and_text(self):
        project = apply_edits(new_project("Sample"), BATCH)
        self.assertEqual(import_project(export_project(project)), project)
        self.assertEqual(issues(project), [])
        text = outline(project, details=True)
        for expected in [
            "שלום [a]",
            "Yes → Nested @sub [b] [ab]",
            "Nested check",
            "(auto)",
        ]:
            self.assertIn(expected, text)
        self.assertEqual(text.count("FLOW Nested"), 1)
        self.assertNotIn("Nested check", outline(project, "main"))
        self.assertNotIn("Nested check", outline(project))
        with self.assertRaises(Invalid):
            outline(project, "missing")
        edit = [{"op": "update_flow", "flow": "sub", "name": "Shared"}]
        self.assertEqual(outline(apply_edits(project, edit)).count("Shared @sub"), 4)

    def test_preserve_coordinates_and_pins(self):
        p = apply_edits(new_project("Example"), BATCH)
        entry = block(p, "entry")
        entry.update(pinned=True, x=-800, y=180)
        out = apply_edits(
            p, [add("d"), link("back", "d", "a"), link("through", "b", "d")]
        )
        for key in ("a", "b", "c", "entry"):
            self.assertEqual(block(out, key), block(p, key))
        self.clearance(out)
        self.assertNotIn("pinned", block(apply_edits(out, LAYOUT), "entry"))

    def test_compact_columns_follow_names_and_conditions(self):
        def distance(name="OK", label="", *extra):
            batch = [
                add("a"),
                add("b", name=name),
                {**link("ab", "a", "b"), "label": label},
                *extra,
            ]
            p = apply_edits(new_project("Columns"), batch)
            return block(p, "b")["x"] - block(p, "a")["x"]

        # 120 px minimum width, 240 px maximum, plus 100 px between edges.
        self.assertEqual(distance(), 220)
        self.assertEqual(distance("W" * 200), 280)
        self.assertGreater(distance("Prepare update"), distance())
        self.assertGreater(distance("OK", "All mandatory fields are present"), 220)
        self.assertGreater(distance("OK", "", link("second", "a", "b")), 220)
        self.assertGreater(distance("OK", "", link("retry", "b", "a")), 220)
        self.assertGreater(distance("OK", "", link("retry", "a", "a")), 220)

    def test_shared_fallback_and_saved_reading_state(self):
        p = apply_edits(new_project("Fork"), BATCH + [link("fallback", "b", "c")])
        self.assertEqual(block(p, "b")["x"], block(p, "c")["x"])
        self.assertEqual(block(p, "c")["y"] - block(p, "b")["y"], 184)
        block(p, "b")["expanded"] = True
        block(p, "end")["x"] += 39  # Previous editor's unpinned offset.
        p["flows"][0]["view"] = {"x": 4, "y": 3, "zoom": 0.8}
        p["trail"][0]["view"] = {"x": 50, "y": 3, "zoom": 1}
        renamed = apply_edits(
            p,
            [
                {"op": "update_flow", "flow": "sub", "name": "W" * 200},
                {"op": "update_block", "flow": "main", "id": "a", "name": "OK"},
            ],
        )
        self.assertEqual(renamed["trail"], p["trail"])
        self.assertEqual(renamed["flows"][0]["view"], p["flows"][0]["view"])
        for b in p["flows"][0]["blocks"]:
            self.assertEqual(
                block(renamed, b["id"]), b if b["id"] != "a" else {**b, "name": "OK"}
            )
        out = apply_edits(renamed, LAYOUT)
        self.assertEqual(block(out, "b")["x"] - block(out, "a")["x"], 280)
        self.assertTrue(block(out, "b")["expanded"])
        self.assertNotIn("expanded", block(out, "c"))
        self.assertIsNone(out["flows"][0]["view"])
        self.assertIsNone(out["trail"][0]["view"])
        self.assertEqual(import_project(export_project(out)), out)

    def test_add_first_block_with_pinned_entry(self):
        p = apply_edits(new_project("Empty"), LAYOUT)
        block(p, "entry").update(x=0, y=0, pinned=True)
        out = apply_edits(p, [add("a")])
        self.assertEqual(block(out, "entry"), block(p, "entry"))
        self.clearance(out)

    def test_boundary_labels_preserve_coordinates_until_layout(self):
        p = apply_edits(new_project("Boundary"), [add("a")])
        self.assertEqual(block(p, "entry")["x"], -205)
        self.assertEqual(block(p, "end")["x"], 205)
        edit = {"op": "update_arrow", "flow": "main", "label": "Done"}
        out = apply_edits(p, [{**edit, "id": "start"}, {**edit, "id": "exit-a"}])
        self.assertEqual(out["flows"][0]["blocks"], p["flows"][0]["blocks"])
        self.assertFalse(any(a.get("auto") for a in out["flows"][0]["arrows"]))
        arranged = apply_edits(out, LAYOUT)
        self.assertEqual(block(arranged, "entry")["x"], -360)
        self.assertEqual(block(arranged, "end")["x"], 360)

    def test_implicit_exits_and_cascading_changes(self):
        p = apply_edits(new_project("Sample"), BATCH)
        out = apply_edits(p, [link("ba", "b", "a")])
        self.assertFalse(
            any(a.get("auto") and a["source"] == "b" for a in out["flows"][0]["arrows"])
        )
        out = apply_edits(out, [{"op": "remove_arrow", "flow": "main", "id": "ba"}])
        self.assertTrue(
            any(a.get("auto") and a["source"] == "b" for a in out["flows"][0]["arrows"])
        )
        out = apply_edits(p, [{"op": "remove_block", "flow": "main", "id": "b"}])
        removed = {d["id"] for d in changes(p, out) if d["action"] == "removed"}
        self.assertEqual(removed, {"ab", "exit-b", "b"})
        out = apply_edits(p, [{"op": "set_entry", "flow": "main", "target": "c"}])
        self.assertIn("main/a · Unreachable block", issues(out))
        out = apply_edits(
            p,
            [
                {"op": "update_arrow", "flow": "main", "id": "exit-b", "label": "Done"},
                link("ba", "b", "a"),
            ],
        )
        self.assertTrue(
            any(
                a["label"] == "Done" and not a.get("auto")
                for a in out["flows"][0]["arrows"]
            )
        )

    def test_reference_and_breadcrumb_removal(self):
        p = apply_edits(new_project("Example"), BATCH)
        p["trail"].append({"flow": "sub", "via": "b", "view": None})
        with self.assertRaises(Invalid):
            apply_edits(p, [{"op": "remove_flow", "flow": "sub"}])
        out = apply_edits(
            p, [{"op": "update_block", "flow": "main", "id": "b", "ref": "main"}]
        )
        self.assertIsNone(out["trail"][1]["via"])
        self.assertIn("Recursive reference", str(issues(out)))
        self.assertEqual(outline(out).count("FLOW "), 2)
        out = apply_edits(
            p,
            [
                {"op": "remove_flow", "flow": "sub"},
                *[{"op": "remove_block", "flow": "main", "id": k} for k in ("b", "c")],
            ],
        )
        self.assertEqual(out["trail"], p["trail"][:1])
        self.assertEqual(len(out["flows"]), 1)

    def test_invalid_operations_preserve_input(self):
        p = apply_edits(new_project("Sample"), BATCH)
        original = deepcopy(p)
        for bad in [
            None,
            0,
            {},
            ["x"],
            {"op": "oops", "flow": "main"},
            add("a"),
            add("x", x=3),
            add("y", x=True, y=1),
            add("x", icon="no-such-icon"),
            add("x", name=" "),
            add("x", ref="main"),
            add("x", unexpected=True),
            link("xx", "a", "missing"),
            link("x", "a", "entry"),
            link("x", "end", "b"),
            link("x", "entry", "b"),
            link("ab", "a", "b"),
            {"op": "remove_block", "flow": "main", "id": "entry"},
            {"op": "remove_flow", "flow": "main"},
            {"op": "layout", "flow": "nope"},
            {"op": "update_arrow", "flow": "main", "id": "ab", "target": []},
            {"op": "remove_arrow", "flow": "main", "id": "exit-b"},
        ]:
            with self.subTest(bad=bad), self.assertRaises(Invalid):
                apply_edits(p, [{"op": "rename_project", "name": "Attempt"}, bad])
            self.assertEqual(p, original)

    def clearance(self, project):
        definitions = {f["id"]: f for f in project["flows"]}
        for flow in project["flows"]:
            widths = {b["id"]: card_width(b, definitions) for b in flow["blocks"]}
            for a, b in combinations(flow["blocks"], 2):
                if abs(a["y"] - b["y"]) >= 90:
                    continue
                half = (widths[a["id"]] + widths[b["id"]]) / 2
                gap = 47 if "kind" in a or "kind" in b else 100
                self.assertGreaterEqual(abs(a["x"] - b["x"]) - half, gap, (a, b))

    def test_layout_samples_and_legacy(self):
        projects = [example()] + [
            import_project((ROOT / "examples" / f"{name}.flow").read_bytes())
            for name in ("fileguard", "flight-417")
        ]
        for p in projects:
            old = deepcopy(p)
            out = apply_edits(p, LAYOUT)
            self.assertEqual(p, old)
            self.assertEqual(issues(out), [])
            self.assertEqual(apply_edits(out, LAYOUT), out)
            self.clearance(out)
            if p["name"] != "CSV Processor":
                for d in changes(p, out):
                    self.assertEqual(d["action"], "modified")
                    self.assertLessEqual(
                        d["after"].keys(), {"view", "pinned", "x", "y"}
                    )

    def test_seeded_graphs(self):
        rng = random.Random(719)
        for _ in range(150):
            n = rng.randrange(1, 46)
            batch = [add(i) for i in range(n)]
            batch.extend(
                link(i, rng.randrange(n), rng.randrange(n))
                for i in range(rng.randrange(n * 3))
            )
            p = apply_edits(new_project("Random"), batch)
            self.clearance(p)
            self.assertEqual(apply_edits(p, LAYOUT), p)
            self.assertEqual(import_project(export_project(p)), p)

    def test_deep_cycle(self):
        n = 3000
        batch = [add(i) for i in range(n)]
        batch.extend(link(i, i, (i + 1) % n) for i in range(n))
        p = apply_edits(new_project("Loop"), batch)
        self.assertEqual(len(issues(p)), n)
        self.assertEqual(len({b["x"] for b in p["flows"][0]["blocks"]}), n + 2)
        self.assertEqual(apply_edits(p, LAYOUT), p)


class IntegrationTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.server = create_server(0, self.root / "db")
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        Thread(
            target=self.server.serve_forever,
            kwargs={"poll_interval": 0.01},
            daemon=True,
        ).start()
        self.port = str(self.server.server_port)

    def api(self, route, **data):
        request = Request(
            "http://127.0.0.1:" + self.port + "/api/" + route,
            data=encode(data) if data else None,
            headers={"Content-Type": "application/json"},
        )
        with urlopen(request, timeout=10) as response:
            return decode(response.read())

    def cli(self, *args, batch=BATCH, status=0):
        result = subprocess.run(
            [sys.executable, ROOT / "flow.py", *args, "--port", self.port, "--json"],
            input=encode(batch),
            capture_output=True,
            check=False,
            timeout=10,
            cwd=self.root,
        )
        self.assertEqual(result.returncode, status, result.stderr)
        return json.loads(result.stdout if status != 2 else result.stderr)

    def test_offline(self):
        self.cli("new", "Empty", "--file", "start.flow")
        self.cli("validate", "--file", "start.flow", "--strict", status=1)
        self.cli("apply", "-", "--file", "start.flow", status=2)
        preview = self.cli("preview", "-", "--file", "start.flow")
        applied = self.cli("apply", "-", "--file", "start.flow", "-o", "next.flow")
        self.assertEqual(preview["changes"], applied["changes"])
        self.cli("apply", "-", "--file", "start.flow", "-o", "next.flow", status=2)
        self.cli("validate", "--file", "next.flow", "--strict")
        self.cli("layout", "--apply", "--file", "next.flow", "--in-place")
        self.assertEqual(
            self.cli("read", "--file", "next.flow", "--flow", "sub")["flow"]["name"],
            "Nested",
        )
        before = (self.root / "next.flow").read_bytes()
        self.cli(
            "apply", "-", "--file", "next.flow", "--in-place", batch=[{}], status=2
        )
        self.assertEqual((self.root / "next.flow").read_bytes(), before)

    def test_cli_and_http(self):
        key = self.cli("new", "Agent")
        opts = ["--id", str(key["id"]), "--revision", str(key["revision"])]
        before = self.api("workspace")
        self.cli("apply", "-", status=2)
        preview = self.api("preview", **key, operations=BATCH)
        result = self.cli("propose", "-", *opts)
        self.assertEqual(preview["changes"], result["changes"])
        self.assertEqual(self.api("proposal", **key)["operations"], BATCH)
        self.assertEqual(self.api("workspace"), before)
        self.api("new", name="Another")
        result = self.cli("apply", "-", *opts)
        self.assertEqual(result["revision"], key["revision"] + 1)
        read = self.cli("read", "--id", str(key["id"]))
        self.assertEqual(read["project"], preview["project"])
        self.assertEqual(self.api("workspace")["project"]["name"], "Another")
        key["revision"] = result["revision"]
        self.assertIsNone(self.api("proposal", **key)["operations"])
        self.assertEqual(self.api("text", **key)["text"], outline(read["project"]))
        self.cli("apply", "-", *opts, status=2)
        self.assertEqual(
            self.api("patch", **key, operations=LAYOUT)["revision"], key["revision"]
        )

    def test_atomic_failures_and_race(self):
        state = self.api("new", name="Race")
        key = {"id": state["id"], "revision": state["revision"]}
        for ops in (
            None,
            {},
            [],
            BATCH + [link("fail", "a", "missing")],
            BATCH + [add("a")],
        ):
            with self.assertRaises(HTTPError) as e:
                self.api("patch", **key, operations=ops)
            self.assertEqual(e.exception.code, 400)
            self.assertEqual(self.api("workspace"), state)

        def race(i):
            try:
                self.api("patch", **key, operations=[add(i)])
                return 200
            except HTTPError as e:
                return e.code

        with ThreadPoolExecutor(max_workers=6) as pool:
            self.assertCountEqual(pool.map(race, range(6)), [200] + [409] * 5)
        saved = self.api("workspace")
        self.assertEqual(saved["revision"], key["revision"] + 1)
        self.assertEqual(len(saved["project"]["flows"][0]["blocks"]), 3)
