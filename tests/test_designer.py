import io
import json
import sqlite3
import tempfile
import unittest
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from shutil import copyfile
from threading import Thread

from flow_designer.project import (
    ICONS,
    LEGACY_ICONS,
    Invalid,
    decode,
    encode,
    example,
    export_project,
    import_project,
    new_project,
    validate,
)
from flow_designer.server import create_server


class ArchiveTests(unittest.TestCase):
    def test_only_json_and_one_definition_per_flow(self):
        project = example()
        project["name"] = "דוגמה ⟶ CSV"
        data = export_project(project)
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            self.assertCountEqual(
                z.namelist(),
                ["project.json", "flows/main/flow.json", "flows/csv/flow.json"],
            )
            for path in z.namelist():
                self.assertIsInstance(json.loads(z.read(path)), dict)
            main = json.loads(z.read("flows/main/flow.json"))
            self.assertEqual(
                [b["ref"] for b in main["blocks"] if "ref" in b], ["csv", "csv"]
            )
        self.assertEqual(import_project(data), project)

    def test_operation_icons(self):
        self.assertTrue(10 <= len(ICONS) <= 40)
        sprite = ET.parse(
            Path(__file__).resolve().parents[1] / "web" / "assets" / "icons.svg"
        )
        drawings = set()
        for key in ICONS:
            (symbol,) = sprite.findall(f".//{{*}}symbol[@id='{key}']")
            drawings.add(tuple(ET.tostring(child).strip() for child in symbol))
        self.assertEqual(len(drawings), len(ICONS))
        project = example()
        for key in ICONS + LEGACY_ICONS:
            with self.subTest(icon=key):
                project["flows"][0]["blocks"][0]["icon"] = key
                project["flows"][1]["icon"] = key
                self.assertEqual(import_project(export_project(project)), project)

    def test_description_fields_roundtrip(self):
        project = example()
        flow = project["flows"][0]
        flow["blocks"][0]["expanded"] = True
        flow["blocks"][1]["expanded"] = True
        flow["arrows"][0]["description"] = "Longer note.\nSecond line."
        self.assertEqual(import_project(export_project(project)), project)
        flow["arrows"][0]["description"] = 1
        with self.assertRaises(Invalid):
            validate(project)
        del flow["arrows"][0]["description"]
        flow["blocks"][0]["expanded"] = "yes"
        with self.assertRaises(Invalid):
            validate(project)

    def test_loops_and_recursive_references_roundtrip(self):
        project = example()
        flow = project["flows"][1]
        flow["blocks"].append({"id": "recursive", "ref": "main", "x": 20, "y": 30})
        flow["arrows"].append(
            {"id": "retry", "source": "check", "target": "open", "label": "Retry"}
        )
        self.assertEqual(import_project(export_project(project)), project)

    def test_entry_and_end_blocks(self):
        project = example()
        flow = project["flows"][0]
        flow["entry"] = "start"
        flow["blocks"].extend(
            [
                {"id": "start", "kind": "entry", "x": -590, "y": 0},
                {"id": "finish", "kind": "end", "x": 590, "y": 30, "pinned": True},
            ]
        )
        flow["arrows"].extend(
            [
                {"id": "first", "source": "start", "target": "read", "label": ""},
                {
                    "id": "early",
                    "source": "read",
                    "target": "finish",
                    "label": "Cancel",
                },
                {
                    "id": "shown",
                    "source": "preview",
                    "target": "finish",
                    "label": "",
                    "auto": True,
                },
                {
                    "id": "saved",
                    "source": "save",
                    "target": "finish",
                    "label": "",
                    "auto": True,
                },
            ]
        )
        self.assertEqual(import_project(export_project(project)), project)
        for source, target in [
            ("start", "save"),
            ("save", "start"),
            ("finish", "save"),
            ("start", "finish"),
        ]:
            with self.subTest(source=source, target=target):
                flow["arrows"].append(
                    {"id": "bad", "source": source, "target": target, "label": ""}
                )
                with self.assertRaises(Invalid):
                    validate(project)
                flow["arrows"].pop()
        flow["arrows"].pop(4)
        with self.assertRaises(Invalid):
            validate(project)
        flow["blocks"][-1]["kind"] = "entry"
        with self.assertRaises(Invalid):
            validate(project)

    def test_invalid_archive(self):
        for path, body in [
            ("../extra.json", b"{}"),
            ("readme.txt", b""),
            ("project.json", b"{}"),
            (
                "project.json",
                b'{"version":2, "main":"m", "name":"P", "trail":[], "flows":[]}',
            ),
            ("flows/csv/flow.json", b'{"id":"wrong"}'),
        ]:
            with self.subTest(path=path):
                out = io.BytesIO()
                with (
                    zipfile.ZipFile(io.BytesIO(export_project(example()))) as src,
                    zipfile.ZipFile(out, "w") as dst,
                ):
                    for item in src.namelist():
                        if item != path:
                            dst.writestr(item, src.read(item))
                    dst.writestr(path, body)
                with self.assertRaises(Invalid):
                    import_project(out.getvalue())
        for bad in (b'{"v":1,"v":2}', b'{"n":NaN}', b"\xff"):
            with self.assertRaises(Invalid):
                decode(bad)

    def test_reject_invalid_graph(self):
        for field, value in [
            ("entry", "missing"),
            (
                "arrows",
                [{"id": "a", "source": "read", "target": "missing", "label": ""}],
            ),
            ("blocks", [{"id": "read", "x": 1, "y": 2, "ref": "other"}]),
            ("view", {"x": 2, "y": 0, "zoom": 0}),
            ("icon", "bogus"),
            ("id", "../escape"),
        ]:
            with self.subTest(field=field):
                project = example()
                project["flows"][0][field] = value
                with self.assertRaises(Invalid):
                    validate(project)


class ServerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.start(self.root / "first" / "designer.sqlite3")

    def start(self, path):
        self.server = create_server(0, path)
        self.thread = Thread(target=self.server.serve_forever, args=(0.02,))
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/"
        self.addCleanup(self.stop)

    def stop(self):
        if self.thread.is_alive():
            self.server.shutdown()
            self.server.server_close()
            self.thread.join()

    def api(self, route="workspace", data=None, **headers):
        if isinstance(data, dict):
            data = encode(data)
            headers["Content-Type"] = "application/json"
        elif data:
            headers["Content-Type"] = "application/zip"
        req = urllib.request.Request(self.url + "api/" + route, data, headers)
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.read() if route in ("export", "recovery") else json.load(resp)

    def test_browser_files(self):
        for path, mime in [
            ("", "text/html"),
            ("index.html", "text/html"),
            ("editor/editing.js", "text/javascript"),
            ("graph/diagram.js", "text/javascript"),
            ("review/graph.css", "text/css"),
            ("assets/icons.svg?v=3", "image/svg+xml"),
            ("assets/roboto.woff2", "font/woff2"),
        ]:
            with (
                self.subTest(path=path),
                urllib.request.urlopen(self.url + path, timeout=5) as response,
            ):
                self.assertEqual(response.headers.get_content_type(), mime)
                self.assertTrue(response.read())
        for path in ("data/designer.sqlite3", "docs/guide.md", "assets/Inter-LICENSE"):
            with self.assertRaises(urllib.error.HTTPError, msg=path) as err:
                urllib.request.urlopen(self.url + path, timeout=5)
            self.assertEqual(err.exception.code, 404)
            err.exception.close()

    def test_upgrade_and_save_theme(self):
        original = self.api()
        self.assertEqual(original["theme"], "light")
        path = self.server.database
        self.stop()
        # Reproduce the workspace schema from before theme preferences.
        db = sqlite3.connect(path)
        db.execute("ALTER TABLE workspace RENAME TO old_workspace")
        db.execute("CREATE TABLE workspace AS SELECT active FROM old_workspace")
        db.execute("DROP TABLE old_workspace")
        db.close()
        self.start(path)
        self.assertEqual(self.api(), original)
        self.api("theme", {"theme": "dark"})
        self.assertEqual(self.api(), {**original, "theme": "dark"})
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.api("theme", {"theme": "unknown"})
        self.assertEqual(err.exception.code, 400)
        err.exception.close()
        self.stop()
        self.start(path)
        self.assertEqual(self.api(), {**original, "theme": "dark"})
        with urllib.request.urlopen(self.url, timeout=5) as response:
            self.assertIn(b'data-theme="dark"', response.read())
        self.assertEqual(self.api("new", {"name": "Second"})["theme"], "dark")

    def test_panel_sizes_are_workspace_preferences(self):
        state = self.api()
        self.api("panel", {"name": "properties", "pixels": 430})
        for key in ("id", "revision", "project"):
            self.assertEqual(state[key], self.api()[key])
        self.assertEqual(
            self.api("new", {"name": "Second"})["panels"], {"properties": 430}
        )
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.api("panel", {"name": "explorer", "pixels": -1})
        self.assertEqual(err.exception.code, 400)
        err.exception.close()
        self.api("panel", {"name": "properties", "pixels": None})
        self.assertEqual(self.api()["panels"], {})

    def test_move_single_file(self):
        self.api("theme", {"theme": "dark"})
        self.api("panel", {"name": "explorer", "pixels": 355})
        before = self.api()
        self.api("new", {"name": "Another project"})
        self.api("open", {"id": before["id"]})
        project = before["project"]
        project["flows"][0]["view"] = {"x": 52.125, "y": -99, "zoom": 1.2}
        project["trail"][0]["view"] = project["flows"][0]["view"]
        project["trail"].append({"flow": "csv", "via": "importCsv", "view": None})
        project["flows"][1]["blocks"][0]["description"] = "Test saved state."
        self.api(
            "save",
            {"id": before["id"], "revision": before["revision"], "project": project},
        )
        expected = self.api()
        self.assertEqual(expected["project"], project)
        self.assertEqual(len(expected["projects"]), 2)
        self.stop()
        folder = self.root / "second"
        folder.mkdir()
        target = folder / "designer.sqlite3"
        copyfile(self.server.database, target)
        self.start(target)
        self.assertEqual(self.api(), expected)
        self.assertEqual(list(folder.iterdir()), [target])

    def test_export_and_import_as_new_project(self):
        old = self.api()
        data = self.api("export", {"id": old["id"], "revision": old["revision"]})
        new = self.api("import", data)
        self.assertEqual(old["project"], new["project"])
        self.assertNotEqual(old["id"], new["id"])
        self.assertEqual(len(new["projects"]), 2)
        self.assertEqual(self.api(), new)
        self.assertEqual(
            self.api("delete", {"id": new["id"], "revision": new["revision"]}), old
        )

    def test_failed_import_and_stale_save_preserve_state(self):
        state = self.api()
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.api("import", b"not a zip")
        self.assertEqual(err.exception.code, 400)
        err.exception.close()
        self.assertEqual(self.api(), state)
        change = {
            "id": state["id"],
            "revision": state["revision"],
            "project": new_project("Saved"),
        }
        self.api("save", change)
        change["project"] = new_project("Stale edit")
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.api("save", change)
        self.assertEqual(err.exception.code, 409)
        err.exception.close()
        self.assertEqual(self.api()["project"]["name"], "Saved")

    def test_recover_draft_without_overwriting_newer_revision(self):
        stored = self.api()
        draft = new_project("Unsaved draft")
        data = self.api("recovery", {"project": draft})
        self.assertEqual(import_project(data), draft)
        self.assertEqual(self.api(), stored)
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.api("recovery", {"project": {}})
        self.assertEqual(err.exception.code, 400)
        err.exception.close()

    def test_reject_other_origins(self):
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.api("new", {"name": "Test"}, Origin="https://example.org")
        self.assertEqual(err.exception.code, 403)
        err.exception.close()


if __name__ == "__main__":
    unittest.main()
