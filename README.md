# Flow Designer

Flow Designer is a local browser editor for the hierarchical flowcharts described in [the design brief](flow-designer.mdx). Each project has a main flow and a library of reusable flows.

## Start on Windows or Linux

Install [uv](https://docs.astral.sh/uv/), open a terminal in the repository, and run

```sh
uv run designer.py
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765) in a browser. Keep the terminal running. Use Ctrl+C to stop the server. If the port is busy, use `uv run designer.py --port 8766` and open the URL it prints.

The Python 3.11+ server uses the standard library and listens on the local machine only. The browser assets are included. The first run may require internet access for uv to install Python. There is no frontend build step.

## Try the editor

A new database opens **CSV Processor**. Open the upper **Read CSV** reference and edit **Check columns**. Return with the back arrow and open the lower **Read CSV**. Both references show the edit, while each keeps its own position and outgoing arrow. Use the project name in the header to create a blank project or switch between projects.

- Double-click empty space to place a block. The first block is the entry point. Select another block and use its play icon to change the entry point.
- Drag a connection point onto a block, or press **C** and pick the source and destination. Arrow labels are optional free text. Select an arrow to edit its label or delete it.
- Select a block to edit it or convert it into a reusable flow. **Flow** in the bottom toolbar inserts a reference. The plus next to **Reusable flows** creates a standalone definition.
- Shift-click blocks or drag a selection box and choose **Extract flow**. All incoming arrows must lead to a single entry block. Outgoing labels stay with the caller. Select a reference and use the copy icon to make an independent copy including its nested definitions.
- Use **/** to search. The flow options menu lists all uses. The checks at the bottom of Explorer flag missing block descriptions, empty or unused flows, unreachable blocks, and recursive references.
- Hold Space and drag to pan, use the wheel to zoom, and press **F** to fit. Use **?** for keyboard shortcuts.

## Move the whole workspace

All saved data lives in **`data/designer.sqlite3`** relative to the repository. It includes all projects, the active project, shared definitions, connections, positions, navigation paths and saved canvas views. Undo history, selection, open menus and search text are temporary.

1. Wait for **Saved**, close the browser tab, and stop the server before copying the database. SQLite may create a temporary journal during writes.
2. On the new machine, clone or copy the source. Create `data` and put the file at `data/designer.sqlite3`. If you already launched the app there, stop it first and back up any existing database before replacing it.
3. Run `uv run designer.py` and open the local URL. The app creates the sample workspace only when it needs to initialize an empty database.

Use one editing tab per project. If two tabs edit the same revision, the server rejects the stale save to protect the newer version.

## Move one project

**Export** writes the active project to a single `.flow` file. **Import** validates the file and opens it as a new project, leaving the original intact. Projects with identical names are separate.

The version 1 format is a ZIP archive containing only UTF-8 JSON files. For the included example the hierarchy is

```text
project.json
flows/main/flow.json
flows/csv/flow.json
```

The manifest holds the format version, project name, main flow ID, ordered definition IDs, and navigation trail. Each definition owns its name, description, icon, entry block, blocks, arrows and canvas view. A reference stores its own block ID and position plus a definition ID. Each definition appears once even if used repeatedly or recursively. IDs are independent of machine paths. The project size limit is 32 MiB of expanded JSON. Imports are read in memory.

## Tests

Run `uv run python -m unittest discover -s tests -v` to test archive round trips, validation, revision conflicts, and restoring from one SQLite file. Tests use temporary databases.

The optional browser regression test uses Chromium through Playwright. Install the test browser once with `uv run --with playwright python -m playwright install chromium`, then run `uv run --with playwright python -m tests.browser`.

## Bundled assets

[Inter license](web/Inter-LICENSE) · [Lucide license](web/Lucide-LICENSE)
