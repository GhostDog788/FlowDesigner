# Flow Designer

Flow Designer is a local browser editor for the hierarchical flowcharts described in [the design brief](flow-designer.mdx). Each project has a main flow and a library of reusable flows.
See the [issue log](ISSUES.md) for reported problems, screenshots, and fixes.

## Start on Windows or Linux

Install [uv](https://docs.astral.sh/uv/), open a terminal in the repository, and run

```sh
uv run designer.py
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765) in a browser. Keep the terminal running. Use Ctrl+C to stop the server. If the port is busy, use `uv run designer.py --port 8766` and open the URL it prints.

The Python 3.11+ server uses the standard library and listens on the local machine only. The browser assets are included. The first run may require internet access for uv to install Python. There is no frontend build step.

## Try the editor

A new database opens **CSV Processor**. Select the lower **Read CSV** block. Details identifies the **Import** branch and shows **File is valid → Save records**. Select **2 uses** to compare the **Preview** branch. Both placements share the steps inside Read CSV. Each has its own position and outgoing arrows.

### Explore Flight 417

Open the project menu and choose **Import project…** to load [Flight 417](examples/flight-417.flow) as a separate project. If it already appears in the menu, just select it.

A cancelled flight leaves Mira and Leo looking for two seats to Amsterdam. Open **Rebook flight → Find seats → Check itinerary** to see why the nonstop fails. Follow **Sold out** back to the search, or explore **Refund fare → Post refund** to see what happens when a payment reply goes missing. The four placements of **Send update** share the same contact and retry rules.

### Explore FileGuard

Select **FileGuard** in the project menu or choose **Import project…** and load [fileguard.flow](examples/fileguard.flow). Follow **Inspect open → Assess file → Ask scanner → Scan content** to see how a fictional Windows file-system minifilter handles a read-only request for `Invoice.pdf`. Then explore **Track change** to see why saving the file invalidates the previous scan.

The diagram draws on [Microsoft’s Scanner sample](https://learn.microsoft.com/en-us/samples/microsoft/windows-driver-samples/scanner-file-system-minifilter-driver/) and the [FltSendMessage timeout behavior](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/fltkernel/nf-fltkernel-fltsendmessage). FileGuard’s cache, single retry and decision to deny unverified reads in the protected inbox are example policy choices. The project runs no driver and scans no files.

### Review AI edits and arrange a flow

For agents changing a graph, start with [AGENTS.md](AGENTS.md) and the [AI editing guide](docs/ai/README.md). The [worked examples](docs/ai/examples.md) show how to change one path or every caller of a shared flow.

Open the project menu → **Text outline…** to copy a flow or the whole project. Under **Review changes…**, drop a JSON file or click **Choose proposal file**, then click **Preview changes**. You can also choose **Paste JSON**.

**Recent files** keeps the three most recently opened proposal files for each flow in this browser. Select a saved copy to reuse it. If the file changed on disk, choose it again to update the copy. **Clear list** forgets this flow’s copies and leaves the originals untouched.

In **Changes**, use the switch below the graph to choose a layout. **Basic** opens first and emphasizes one edit. **Detailed** shows old and new names and arrow conditions directly on the graph. **Side by side** places the saved and proposed diagrams next to each other. Panning or zooming either diagram moves both.

Blocks look and expand just as they do on the editor canvas. Open a description in **Side by side** to read both versions. Expanding a block in Review leaves your saved flow unchanged.

The **Before** and **After** details below the graph follow the selected edit across layouts. Use the arrows beside the change count to step through the edits in this flow. The separate **Before** and **After** buttons at the top show each diagram without highlights. Try [the example batch](examples/fileguard-review.json) with FileGuard. It adds a failure path to the shared **Audit event** flow.

Use **Full preview** to explore the diagram without editing it. Drag to pan, scroll or pinch to zoom, and follow the ↗ button into a reusable flow. Click a step, arrow or change count to inspect it. In **Changes**, choose **Details** to see the list of edits for this flow. Press Esc to return to the review before applying.

Choose **View options (…) → Auto layout…** to preview tighter spacing in the current diagram. Applying it resets pinned endpoints and saved views for that diagram. One Undo restores the old arrangement.

Saving a project clears any proposal queued with `flow.py propose`. Expanding or collapsing descriptions saves your reading choices, including one save for a bulk change. Browser proposal files and **Recent files** stay available.

Run `python3 flow.py read` to inspect the active project or `python3 flow.py read --file examples/fileguard.flow` to work offline. The [automation guide](docs/automation.md) covers creating projects, editing blocks and arrows, validating, sending proposals, and using the local HTTP API.

### Read a flow

- Blue blocks are individual steps. Lavender blocks with ↗ share a reusable flow. Each block fits its name. Click the chevron to read its description or **Expand all** to open every step in this diagram. Close individual descriptions or choose **Collapse all**. Reopening the project restores your choices.
- A single click on a block or arrow opens **Details**. Use the panel button in the header to hide or show it without losing your selection. Hover highlights a connection, and selecting it keeps the highlight visible while you edit.
- Use **↗** or **Open flow** to enter the selected use. The header shows how you got there. The return link shows what follows in the parent. Use Back or Alt + ← to return to the same placement. Opening a definition directly from **Explorer** starts a separate breadcrumb trail.
- In **Details**, select a destination to follow it or use the small arrow beside it to inspect the full condition and description. Hover or focus a connection to highlight its route. Press Escape to dismiss the panel.
- Press **/** to search block names, descriptions and branch conditions. **Checks** lists unreachable steps, recursive references, missing descriptions and empty or unused flows.
- Hold Space and drag to pan. Zoom with the wheel or reset to 100% with the percentage button. **Fit all** (F) shows the whole diagram. At low zoom, select a step and choose **Read**. The view menu (…) includes **Previous view**, a minimap and **Read path**.
- On screens narrower than 600 pixels, populated flows start in **Path**. Follow conditions one step at a time. Tap the current step name to open Details. Switch to **Canvas** to rearrange blocks. Switching views preserves the saved diagram layout.
- Toggle **Explorer** in the header. Drag either panel divider to resize it, or use the arrow keys while the divider has focus. Hold Shift for larger steps. Double-click or press Enter to reset. On narrow screens, resize Details from its top edge. Use the moon or sun in the header to switch themes.

### Build and edit

- Edit a name, description or arrow condition in **Details**. You can also double-click a block name, an expanded description or an arrow label on the graph. Double-click a bare line to add a condition. Removing the text keeps the connection.
- Press Enter or leave the field to save. Shift + Enter adds a line to a description. Escape cancels. Each saved edit takes one Undo. Renaming a shared flow updates all its uses. Expanding a block affects only that placement.
- Right-click the canvas to **Go back** to the previous flow or **Create block** at the pointer. Right-clicking an existing block places the new one in nearby open space.
- You can also choose **Add block** or double-click empty space. Use **Change** beside the operation to browse the 24 choices. Hover over a choice or use the arrow keys for an explanation.
- Entry connects to the first step automatically. Select Entry and **Choose first block** to change it. Move Entry or End to fix its position.
- Drag a connection point onto a block, or choose **Connect** and click two blocks. Release over empty space or press Escape to discard a drag. In **Add arrow**, the condition and description are optional. Cancel or Escape discards the draft. Connecting Entry changes the first step immediately.
- A dashed arrow connects a step with no outgoing arrows to End automatically. Before adding a different branch, choose **Keep this exit** in Details if both paths should remain. Giving the exit a condition or description also keeps it.
- **Use flow** inserts a reference. The plus beside **Reusable flows** in Explorer creates a standalone definition. Select a regular block and choose **More actions → Convert to flow** to reuse it.
- Editing a shared definition changes all its uses. To change Import alone, select its Read CSV placement and choose **More actions → Make this use independent…**. This copies the nested definitions too.
- Shift-click blocks or drag a box around them. Drag a selected block, the shaded space between blocks or the **Move** handle to move them together. Press Escape during the drag to cancel. One Undo restores the whole group.
- Choose **Extract…** to turn a selection into a reusable flow. All incoming arrows must reach one selected step. Outgoing labels stay with the caller.

### Work without dragging

Focus the canvas and use ← or → to move between blocks and connections. Use ↑ or ↓ to cycle through outgoing choices. Enter opens a reference or edits a regular block or arrow. Press F2 to edit the selected name or condition. Press Shift + F10 for the selection menu. **Connect to…** opens a searchable destination list. Press **C** then Enter to choose endpoints from the keyboard.

Use Shift + Enter on steps in Explorer to select several. On the canvas, use Shift + arrow keys to move the selection or Enter to extract several selected steps. For a group, click **Move** and then click where the center of the selection should go. For a single block, choose **More actions → Move…**. Open **Keyboard shortcuts** from the view menu or press **?** to review or disable single-key shortcuts.

## Choosing an operation

Choose the icon that describes the main result of the step. For example, opening a CSV uses **Disk file**, parsing its rows uses **Transform**, checking its columns uses **Validation**, and saving records uses **App storage**.

| Group | When to use each operation |
| --- | --- |
| Interaction | **User input** asks for a response. **Display** presents information on screen. **Messaging** delivers a notification or message. **Command line** handles shell commands. |
| Resources | **Disk file** handles files and folders. **App storage** handles persistent records. **Network** communicates with a service. **Device** controls hardware. |
| Data | **Search** finds matching items. **Transform** converts formats. **Calculation** produces a numeric result. **Validation** checks data against rules. |
| Flow control | **Decision** selects a path. **Repeat** runs steps again. **Wait** pauses execution. **Event** sends or handles a trigger. |
| Runtime | **Settings** configures the app. **State** tracks temporary values. **Coordination** synchronizes tasks. **Lifecycle** initializes or shuts down a component. |
| Support | **Access control** checks identity or permissions. **Recovery** responds to failures. **Logging** records diagnostics. **General** marks a step whose purpose is still undecided. |

Older projects display **Data file** as **Disk file** and **Batch** as **Repeat**. The editor accepts both previous icon IDs when importing an archive.

## Move the whole workspace

The workspace lives in **`data/designer.sqlite3`** relative to the repository. It includes all projects, the active project, shared definitions, connections, positions, expanded descriptions, navigation paths and saved canvas views. Theme and panel sizes are workspace preferences shared across projects and excluded from .flow exports. The browser remembers the Path or Canvas choice, desktop Explorer visibility and single-key shortcut preference. Undo history, selection, open menus and search text are temporary.

1. Changes save automatically in the background. If a save fails, use **Retry**. Close the browser tab and stop the server before copying the database. If the browser warns of unsaved changes, stay on the page until the save completes. SQLite may create a temporary journal during writes.
2. On the new machine, clone or copy the source. Create `data` and put the file at `data/designer.sqlite3`. If you already launched the app there, stop it first and back up any existing database before replacing it.
3. Run `uv run designer.py` and open the local URL. The app creates the sample workspace only when it needs to initialize an empty database.

Use one editing tab per project. If two tabs edit the same revision, the server rejects the stale save to protect the newer version. Choose **Download draft** before **Reload saved version** to keep your unsaved edits. The draft download requires the local server to be reachable. Import the draft as a separate project to compare versions.

## Move one project

Open the project name in the header to create or switch projects. **Export .flow** writes the active project to a single `.flow` file. **Import project…** validates the file and opens it as a new project, leaving the original intact. Projects with identical names are separate.

The version 1 format is a ZIP archive containing only UTF-8 JSON files. For the included example the hierarchy is

```text
project.json
flows/main/flow.json
flows/csv/flow.json
```

The manifest holds the format version, project name, main flow ID, ordered definition IDs, and navigation trail. Each definition owns its name, description, icon, entry block, blocks, arrows and canvas view. A reference stores its own block ID and position plus a definition ID. Entry and End blocks have a `kind` field and can store a `pinned` position. Automatic End arrows have `auto` set to true. When the editor opens an older project, it adds these blocks and connects Entry to the previous starting block. Atomic blocks and references can store an optional `expanded` flag. Arrows may include a `description` alongside their label. Each definition appears once even if used repeatedly or recursively. IDs are independent of machine paths. The project size limit is 32 MiB of expanded JSON. Imports are read in memory.

## Tests

Run `uv run python -m unittest discover -s tests -v` to test archive round trips, validation, revision conflicts, and restoring from one SQLite file. Tests use temporary databases.

The optional browser regression test uses Chromium through Playwright. Install the test browser once with `uv run --with playwright python -m playwright install chromium`, then run `uv run --with playwright python -m tests.browser`.

Run `uv run --with playwright python -m tests.reading` for branch navigation, keyboard editing, responsive layouts, draft recovery and a 30-step diagram with a library of 200 additional definitions. For Firefox, install it with `uv run --with playwright python -m playwright install firefox` and run `uv run --with playwright python -m tests.reading firefox`.

Run `uv run --with playwright python -m tests.inline` and `uv run --with playwright python -m tests.inline firefox` to check block sizing, inline edits, Details, shared names, bulk expansion, Undo and export.

To stress-test the arrow router alone, run `node tests/routing.mjs` with Node.js 22 or later. It checks arrow direction, card clearance, parallel paths, loops, narrow gaps and obstacle changes during a drag. The application itself does not require Node.js.

Run `uv run --with playwright python -m tests.review` and `uv run --with playwright python -m tests.review firefox` to exercise review, cancellation, applying a batch, undo, stale revisions, phone sizing and automatic layout of both bundled projects. Run `uv run --with playwright python -m tests.comparison` to check the three comparison layouts, selection across views, linked navigation and the tile grid. The standard unit suite also exercises offline files, the CLI, concurrent writes, randomized graphs and a 3,000-step cycle.

## Bundled assets

[Inter license](web/Inter-LICENSE) · [Roboto license](web/Roboto-LICENSE) · [Lucide license](web/Lucide-LICENSE)
