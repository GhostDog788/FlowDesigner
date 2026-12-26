"""Loopback-only HTTP server. Start with uv run designer.py."""

import argparse
import sqlite3
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from .edits import apply_edits, changes, fields, terminals
from .project import (
    MAX_SIZE,
    Invalid,
    decode,
    encode,
    example,
    export_project,
    import_project,
    new_project,
    validate,
)
from .read import issues, outline

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
DATABASE = ROOT / "data" / "designer.sqlite3"
TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
}
STATIC = {
    "/" + path.relative_to(WEB).as_posix(): path
    for path in WEB.rglob("*")
    if path.suffix in TYPES and path.is_file()
}
STATIC["/"] = WEB / "index.html"


class Conflict(Exception):
    pass


def insert(db, project):
    validate(project)
    key = db.execute(
        "INSERT INTO projects(name, body) VALUES(?, ?)",
        (project["name"], encode(project)),
    ).lastrowid
    db.execute("UPDATE workspace SET active = ?", (key,))
    return key


def initialize(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("PRAGMA journal_mode=DELETE")
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS projects(
                   id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
                   revision INTEGER NOT NULL DEFAULT 1, body BLOB NOT NULL)""")
        db.execute("CREATE TABLE IF NOT EXISTS workspace(active INTEGER)")
        if not any(
            row[1] == "theme" for row in db.execute("PRAGMA table_info(workspace)")
        ):
            db.execute(
                "ALTER TABLE workspace ADD COLUMN theme TEXT NOT NULL DEFAULT 'light'"
            )
        db.execute("""CREATE TABLE IF NOT EXISTS panel_sizes(
                   name TEXT PRIMARY KEY, pixels INTEGER NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS proposals(
                   project_id INTEGER PRIMARY KEY, revision INTEGER NOT NULL,
                   operations BLOB NOT NULL)""")
        if not db.execute("SELECT active FROM workspace").fetchone():
            db.execute("INSERT INTO workspace(active) VALUES(NULL)")
            insert(db, example())


def workspace(db):
    key, rev, body, theme = db.execute("""SELECT id, revision, body, theme FROM projects
                                  JOIN workspace ON active=id""").fetchone()
    projects = [
        {"id": i, "name": n}
        for i, n in db.execute("SELECT id, name FROM projects ORDER BY id DESC")
    ]
    panels = dict(db.execute("SELECT name, pixels FROM panel_sizes"))
    return {
        "id": key,
        "revision": rev,
        "project": decode(body),
        "projects": projects,
        "panels": panels,
        "theme": theme,
    }


def api(db, route, body):
    if route == "/api/workspace":
        db.execute("BEGIN")
        return workspace(db)
    if route == "/api/import":
        insert(db, import_project(body))
        return workspace(db)
    args = decode(body)
    if not isinstance(args, dict):
        raise Invalid("Expected a JSON object.")
    if route == "/api/recovery":
        # Package the unsaved browser draft without touching the stored revision.
        return export_project(args.get("project"))
    if route == "/api/theme":
        theme = args.get("theme")
        if theme not in ("light", "dark"):
            raise Invalid("Unknown theme.")
        db.execute("UPDATE workspace SET theme=?", (theme,))
        return {"theme": theme}
    if route == "/api/panel":
        name, pixels = args.get("name"), args.get("pixels")
        if name not in ("explorer", "properties", "bottom") or "pixels" not in args:
            raise Invalid("Unknown panel or missing size.")
        if pixels is None:
            db.execute("DELETE FROM panel_sizes WHERE name=?", (name,))
        elif type(pixels) is int and 0 < pixels < 2**31:
            db.execute(
                "INSERT OR REPLACE INTO panel_sizes VALUES (?, ?)", (name, pixels)
            )
        else:
            raise Invalid("Invalid panel size.")
        return {"name": name, "pixels": pixels}
    if route == "/api/new":
        project = new_project(args.get("name"))
        # The first browser visit must not migrate a new CLI project and
        # discard a pending proposal by advancing its revision.
        terminals(project["flows"][0])
        insert(db, project)
        return workspace(db)
    key = args.get("id")
    if type(key) is not int or not 0 < key < 2**63:
        raise Invalid("Missing project ID.")
    read_only = route in ("/api/read", "/api/text", "/api/preview", "/api/proposal")
    db.execute("BEGIN" if read_only else "BEGIN IMMEDIATE")
    row = db.execute(
        "SELECT revision, body FROM projects WHERE id=?", (key,)
    ).fetchone()
    if not row:
        raise Conflict()
    if route == "/api/open":
        db.execute("UPDATE workspace SET active=?", (key,))
        return workspace(db)
    if route == "/api/read":
        return {"id": key, "revision": row[0], "project": decode(row[1])}
    if type(args.get("revision")) is not int or row[0] != args.get("revision"):
        raise Conflict()
    if route == "/api/text":
        flow = args.get("flow")
        if flow is not None and not isinstance(flow, str):
            raise Invalid("Expected a flow ID.")
        return {"text": outline(decode(row[1]), flow, args.get("details") is True)}
    if route == "/api/proposal":
        pending = db.execute(
            "SELECT operations FROM proposals WHERE project_id=? AND revision=?",
            (key, row[0]),
        ).fetchone()
        return {"operations": decode(pending[0]) if pending else None}
    if route in ("/api/preview", "/api/patch", "/api/propose"):
        fields(args, "id revision operations", "operations")
        original = decode(row[1])
        project = apply_edits(original, args["operations"])
        delta = changes(original, project)
        result = {
            "id": key,
            "revision": row[0],
            "changes": delta,
            "issues": issues(project),
        }
        if route == "/api/preview":
            return {**result, "project": project}
        if route == "/api/propose":
            db.execute(
                "INSERT OR REPLACE INTO proposals VALUES(?,?,?)",
                (key, row[0], encode(args["operations"])),
            )
            return result
        if not delta:
            return result
        save_project(db, key, project)
        return {**result, "revision": row[0] + 1}
    if route == "/api/save":
        project = args.get("project")
        validate(project)
        save_project(db, key, project)
        return {"revision": row[0] + 1}
    if route == "/api/export":
        return export_project(decode(row[1]))
    if route == "/api/delete":
        db.execute("DELETE FROM proposals WHERE project_id=?", (key,))
        db.execute("DELETE FROM projects WHERE id=?", (key,))
        db.execute(
            "UPDATE workspace SET active=(SELECT MAX(id) FROM projects) WHERE active=?",
            (key,),
        )
        if not db.execute("SELECT 1 FROM projects").fetchone():
            insert(db, new_project("Untitled project"))
        return workspace(db)
    raise Invalid("Unknown operation.")


def save_project(db, key, project):
    db.execute("DELETE FROM proposals WHERE project_id=?", (key,))
    db.execute(
        "UPDATE projects SET name=?, body=?, revision=revision+1 WHERE id=?",
        (project["name"], encode(project), key),
    )


class Handler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        if isinstance(code, int) and code >= 400:
            super().log_request(code, size)

    def respond(self, status, data, mime="application/json"):
        if isinstance(data, dict):
            data = encode(data)
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        cacheable = mime in ("font/woff2", "image/svg+xml")
        self.send_header(
            "Cache-Control", "private, max-age=3600" if cacheable else "no-store"
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
        )
        self.end_headers()
        self.wfile.write(data)

    def serve(self):
        host = self.headers.get("Host")
        port = self.server.server_port
        if (
            host not in (f"localhost:{port}", f"127.0.0.1:{port}")
            or self.headers.get("Origin", f"http://{host}") != f"http://{host}"
        ):
            return self.respond(403, {"error": "Local access only."})
        path = urlsplit(self.path).path
        if self.command == "GET" and path in STATIC:
            file = STATIC[path]
            data = file.read_bytes()
            if file.suffix == ".html":
                # Apply the saved colors before the first paint, even on a slow project load.
                with closing(sqlite3.connect(self.server.database)) as db:
                    if (
                        db.execute("SELECT theme FROM workspace").fetchone()[0]
                        == "dark"
                    ):
                        data = data.replace(
                            b'data-theme="light"', b'data-theme="dark"', 1
                        )
            return self.respond(200, data, TYPES[file.suffix])
        if self.command == "GET" and path == "/api/workspace":
            raw = None
        elif (
            self.command == "POST"
            and path.startswith("/api/")
            and path != "/api/workspace"
        ):
            if self.headers.get_content_type() not in (
                "application/json",
                "application/zip",
            ):
                return self.respond(415, {"error": "Expected JSON or a .flow archive."})
            try:
                size = int(self.headers.get("Content-Length", "-1"))
            except ValueError:
                size = -1
            if not 0 < size <= MAX_SIZE * 2:
                return self.respond(413, {"error": "File is empty or exceeds 64 MiB."})
            raw = self.rfile.read(size)
        else:
            return self.respond(404, {"error": "Not found."})
        try:
            with closing(sqlite3.connect(self.server.database)) as db, db:
                result = api(db, path, raw)
        except Invalid as exc:
            return self.respond(400, {"error": str(exc)})
        except Conflict:
            return self.respond(
                409,
                {
                    "error": "Project changed in another tab. Reload to see the saved version."
                },
            )
        except sqlite3.Error as exc:
            self.log_error("%s", exc)
            return self.respond(
                503,
                {"error": "Database unavailable. Check disk space and permissions."},
            )
        self.respond(
            200,
            result,
            "application/zip" if isinstance(result, bytes) else "application/json",
        )

    do_GET = do_POST = serve


def create_server(port=8765, database=DATABASE):
    initialize(database)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.database = database
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    with create_server(parser.parse_args().port) as server:
        print(
            f"Flow Designer is ready at http://127.0.0.1:{server.server_port}  (Ctrl+C to stop)",
            flush=True,
        )
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
