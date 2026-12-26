# Flow Designer guide

[Back to the README](../README.md)

Each project has a main flow and a library of reusable flows. A **definition** holds the steps inside a reusable flow. Each **placement** of that flow has its own position and outgoing arrows. Keep that distinction in mind when editing a step that appears in several places.

- [Explore the examples](#explore-the-examples)
- [Read a flow](#read-a-flow)
- [Build and edit](#build-and-edit) · [Work without dragging](#work-without-dragging)
- [Choosing an operation](#choosing-an-operation)
- [Review changes](#review-changes) · [Arrange a flow](#arrange-a-flow)
- [Move one project](#move-one-project) · [Move the whole workspace](#move-the-whole-workspace)

## Explore the examples

### CSV Processor

A new database opens **CSV Processor**. Select the lower **Read CSV** block. **Details** identifies the **Import** branch and shows **File is valid → Save records**. Select **2 uses** to compare the **Preview** branch. Open either placement to see the same steps inside **Read CSV**.

### Flight 417

Select **Flight 417** from the project menu. If it’s missing, choose **Import project…** and load [flight-417.flow](../examples/flight-417.flow) as a separate project.

A cancelled flight leaves Mira and Leo looking for two seats to Amsterdam. Open **Rebook flight → Find seats → Check itinerary** to see why the nonstop fails. Follow **Sold out** back to the search, or explore **Refund fare → Post refund** to see what happens when a payment reply goes missing. The four placements of **Send update** share the same contact and retry rules.

### FileGuard

Select **FileGuard** from the project menu or use **Import project…** to load [fileguard.flow](../examples/fileguard.flow). Follow **Inspect open → Assess file → Ask scanner → Scan content** to see how a fictional Windows file-system minifilter handles a read-only request for `Invoice.pdf`. Then explore **Track change** to see why saving the file invalidates the previous scan.

The diagram draws on [Microsoft’s Scanner sample](https://learn.microsoft.com/en-us/samples/microsoft/windows-driver-samples/scanner-file-system-minifilter-driver/) and the [FltSendMessage timeout behavior](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/fltkernel/nf-fltkernel-fltsendmessage). FileGuard’s cache, single retry and decision to deny unverified reads in the protected inbox are example policy choices. The project runs no driver and scans no files.

## Read a flow

### Follow a branch

- **Blue blocks** are individual steps. **Lavender blocks with ↗** refer to reusable flows. Each block fits its name. Click its chevron to read the description. **Expand all** opens every description in this diagram. Close any individually or choose **Collapse all**. Reopening the project restores your choices.
- **Select a block or arrow** to open **Details**. The header’s panel button hides or shows Details without losing the selection. Press Escape to dismiss the panel.
- **Follow a connection** by selecting its destination in Details. Use the small arrow beside the destination to inspect the full condition and description. Hover or focus a connection to highlight its route. Selecting it keeps the highlight visible while you edit.
- **Enter a reusable flow** with **↗** or **Open flow**. The header shows how you got there. The return link shows what follows in the parent. Use **Back** or Alt + ← to return to the same placement. Opening a definition directly from **Explorer** starts a separate breadcrumb trail.
- **Find a step** with **/** to search names, descriptions and branch conditions. **Checks** lists unreachable steps, recursive references, missing descriptions and empty or unused flows.

### Adjust the view

Hold Space and drag to pan. Zoom with the wheel or click the percentage to reset to 100%. **Fit all** (F) shows the whole diagram. At low zoom, select a step and choose **Read**. The view menu (…) includes **Previous view**, a minimap and **Read path**.

On screens narrower than 600 pixels, populated flows default to **Path** until you choose a view. Follow conditions one step at a time and tap the current step name to open Details. Switch to **Canvas** to rearrange blocks. Switching views preserves the diagram layout.

Toggle **Explorer** in the header. Drag either panel divider, or focus it and use the arrow keys to resize the panel. Hold Shift for larger steps. Double-click or press Enter to reset. On narrow screens, resize Details from its top edge. Use the moon or sun in the header to switch themes.

## Build and edit

### Create a block

Choose **Add block** or double-click empty space. You can also right-click the canvas and choose **Create block** to place it at the pointer. Right-clicking an existing block places the new one in nearby open space. The same menu offers **Go back** to the previous flow.

Use **Change** beside the operation to browse the [24 operations](#choosing-an-operation). Hover over a choice or use the arrow keys for an explanation.

### Edit text

Edit a name, description or arrow condition in **Details**. On the graph, double-click a block name, an expanded description or an arrow label. Double-click a bare line to add a condition. Removing the text keeps the connection.

Press Enter or leave the field to save. Shift + Enter adds a line to a description. Escape cancels. Each saved edit takes one Undo. Editing the name or description of a shared flow updates every use. Expanding a description affects only that placement.

### Connect steps and keep exits

1. **Set the first step.** Entry connects to the first step automatically. Select Entry and **Choose first block** to change it. Moving Entry or End pins its position.
2. **Draw an arrow.** Drag a connection point onto a block, or choose **Connect** and click two blocks. Release over empty space or press Escape to discard a drag. In **Add arrow**, the condition and description are optional. Cancel or Escape discards the draft. Connecting Entry changes the first step immediately.
3. **Check the exit.** A dashed arrow connects a step with no outgoing arrows to End automatically. Before adding another branch, choose **Keep this exit** in Details if both paths should remain. Giving the exit a condition or description also keeps it.

### Reuse a flow or change just one placement

**Use flow** inserts a reference. The plus beside **Reusable flows** in Explorer creates a standalone definition. To reuse a regular block, select it and choose **More actions → Convert to flow**.

Editing a shared definition changes all its uses. To change only **Import** in CSV Processor, select its **Read CSV** placement and choose **More actions → Make this use independent…** before editing. This copies the nested definitions too.

### Move or extract a group

Shift-click blocks or drag a box around them. Drag a selected block, the shaded space between blocks or the **Move** handle to move them together. Press Escape during the drag to cancel. One Undo restores the whole group.

Choose **Extract…** to turn a selection into a reusable flow. All arrows entering the selection must reach the same selected step. Outgoing labels stay with the caller.

## Work without dragging

Focus the canvas to use the keyboard. Open **Keyboard shortcuts** from the view menu or press **?** to review or disable single-key shortcuts.

| Action | Keys |
| --- | --- |
| Select or pan | V for Select, H for Pan |
| Move between blocks and connections | ← or → |
| Cycle through outgoing choices | ↑ or ↓ |
| Open a reference or edit a regular block or arrow | Enter |
| Edit a selected name or condition | F2 |
| Open the selection menu | Shift + F10 |
| Add a block | B |
| Choose arrow endpoints | C, then Enter to confirm an endpoint |
| Select several steps in Explorer | Shift + Enter on each step |
| Move a selection on the canvas | Shift + arrow keys |
| Extract several selected steps on the canvas | Enter |
| Go back | Alt + ← |
| Zoom in or out, fit all | + or −, F to fit |
| Undo or redo | Ctrl + Z or Ctrl + Shift + Z |
| Delete the selection | Delete |
| Search | / |
| Cancel | Escape |

**Connect to…** opens a searchable destination list. To move a group, click **Move** and then click where the center of the selection should go. For a single block, choose **More actions → Move…**.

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

## Review changes

Open the project menu and choose **Text outline…** to copy a flow or the whole project. To try a proposal, open **FileGuard** and use [fileguard-review.json](../examples/fileguard-review.json). It adds a failure path to the shared **Audit event** flow.

### Load a proposal

1. Open the project menu and choose **Review changes…**.
2. Drop a JSON file, click **Choose proposal file** or choose **Paste JSON**.
3. Click **Preview changes** to inspect the proposal before applying it.

**Recent files** keeps the three most recently opened proposal files for each flow in this browser. Select a saved copy to reuse it. If the file changed on disk, choose it again to update the copy. **Clear list** forgets this flow’s copies and leaves the originals untouched.

### Compare the diagrams

In **Changes**, use the switch below the graph to choose a layout.

| Layout | What you see |
| --- | --- |
| **Basic** | The selected edit stands out. This layout opens first. |
| **Detailed** | Old and new names and arrow conditions appear directly on the graph. |
| **Side by side** | The saved and proposed diagrams share pan and zoom. Expand a description to read both versions. |

Blocks expand just as they do on the editor canvas. Expanding a block in Review leaves the saved flow unchanged.

The **Before** and **After** details below the graph follow the selected edit across layouts. Use the arrows beside the change count to step through this flow’s edits. The separate **Before** and **After** buttons at the top show either diagram without highlights.

Use **Full preview** to explore without editing. Drag to pan, scroll or pinch to zoom, and follow **↗** into a reusable flow. Click a step, arrow or change count to inspect it. In **Changes**, choose **Details** to see this flow’s edits. Press Escape to return to the review before applying.

### Work with proposals from the command line

From the repository root, run `python3 flow.py read` to inspect the active project or `python3 flow.py read --file examples/fileguard.flow` to work offline. The [automation guide](automation.md) covers creating projects, editing blocks and arrows, validating, sending proposals and using the local HTTP API.

Saving a project clears any proposal queued with `flow.py propose`. In the editor, expanding or collapsing descriptions saves your reading choices, including one save for a bulk change. Browser proposal files and **Recent files** stay available.

For agents changing a graph, start with [AGENTS.md](../AGENTS.md) and the [AI editing guide](ai/README.md). The [worked examples](ai/examples.md) show how to change one path or every caller of a shared flow.

## Arrange a flow

Choose **View options (…) → Auto layout…** to preview tighter spacing in the current diagram. Applying it resets pinned endpoints and saved views for that diagram. One Undo restores the old arrangement.

## Move one project

Open the project name in the header to create or switch projects. **Export .flow** writes the active project to a single `.flow` file. **Import project…** validates the file and opens it as a new project, leaving the original intact. Projects with identical names are separate.

### Inside a .flow archive

Version 1 is a ZIP archive containing only UTF-8 JSON files. A CSV Processor archive has this structure.

```text
project.json
flows/main/flow.json
flows/csv/flow.json
```

- **Manifest.** `project.json` holds the format version, project name, main flow ID, ordered definition IDs and navigation trail.
- **Definitions.** Each flow owns its name, description, icon, entry block, blocks, arrows and canvas view. Each definition appears once even if used repeatedly or recursively. IDs are independent of machine paths.
- **References.** A reference stores its own block ID and position plus a definition ID. Atomic blocks and references can store an optional `expanded` flag.
- **Endpoints.** Entry and End blocks have a `kind` field and can store a `pinned` position. When the editor opens an older project, it adds these blocks and connects Entry to the previous starting block.
- **Arrows.** Automatic End arrows have `auto` set to `true`. Arrows may include a `description` alongside their label.

Imports are read in memory. The project size limit is 32 MiB of expanded JSON.

## Move the whole workspace

The workspace lives in `data/designer.sqlite3` relative to the repository root.

| Where it’s saved | What it includes |
| --- | --- |
| Workspace database | All projects, the active project, shared definitions, connections, positions, expanded descriptions, navigation paths and saved canvas views |
| Workspace preferences in the database | Theme and panel sizes, shared across projects and excluded from `.flow` exports |
| Browser | Path or Canvas choice, desktop Explorer visibility, single-key shortcut preference and recent proposal copies |
| Temporary session state | Undo history, selection, open menus and search text |

### Copy the database

1. Wait for background saves to finish. If a save fails, use **Retry**. If the browser warns of unsaved changes, stay on the page until the save completes.
2. Close the browser tab and stop the server before copying `data/designer.sqlite3`. SQLite may create a temporary journal during writes.
3. On the new machine, clone or copy the source. Create `data` and put the file at `data/designer.sqlite3`. If you already launched the app there, stop it first and back up any existing database before replacing it.
4. Run `uv run designer.py` and open the local URL. The app creates the sample workspace only when it needs to initialize an empty database.

### Recover a conflicting save

Use one editing tab per project. If two tabs edit the same revision, the server rejects the stale save to protect the newer version. Choose **Download draft** before **Reload saved version** to keep your unsaved edits. The draft download requires the local server to be reachable. Import the draft as a separate project to compare versions.
