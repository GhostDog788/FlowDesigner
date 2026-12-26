# Working with Flow Designer from an AI agent or script

For a user request in plain language, start with the [AI editing workflow](ai/README.md) and [request guide](ai/requests.md). This page covers commands, operation fields and API endpoints.

Use Python 3.11+ from the repository root. The CLI uses only the standard library. All processing stays local. Flow Designer accepts structured edits from an agent or a person. It does not send projects to an AI provider.

## Try a review in FileGuard

1. Open FileGuard. Click the project name → **Review changes…** → **Choose proposal file**. Choose [fileguard-review.json](../examples/fileguard-review.json), then **Preview changes**.
2. Start in **Changes** to see the edits together. Switch to **Before** for the original diagram or **After** for the proposed diagram. Both show clean diagrams without change markers. In **Audit event**, the sample replaces one automatic exit with two labeled arrows. A failed publish now leads to **Count drops**. This shared definition affects both **Inspect open** and **Track change**.
3. Select **Full preview**. Drag or use the arrow keys to pan. Scroll, pinch or use + and − to zoom. Press F to fit the diagram. You can switch flows or follow the ↗ on a shared step. The back arrow restores the parent view.
4. In **Changes**, green marks additions, dashed red lines and borders mark removals, and violet marks edits. If a new step replaces one in the same spot, the removed step shifts aside in this view only. Select a highlighted step or line, choose **Details** to browse the edits, or click a count to jump between edits of that type. Press Esc to exit full preview.
5. Inspect the two additions, one modification and one removal. **Cancel** leaves the project untouched. **Apply changes** saves the whole batch. One **Undo** reverses the browser edit.

**Project name → Text outline…** copies either the current definition or the entire project, with optional descriptions. **View options (…) → Auto layout…** previews an arrangement of the current flow.

## Give an agent a task

> Read the active project with `python3 flow.py read`. Check its error paths. Preserve existing positions. Save the proposed edits as a JSON array. Run preview with the same project ID and revision. Review the warnings and give me the path to the JSON file so I can review it in the browser. Leave the edits unapplied.

For example, with FileGuard active, run the following commands. Replace the example ID and revision with the values printed by the first command.

```sh
python3 flow.py read --flow audit --details
python3 flow.py preview examples/fileguard-review.json --id 3 --revision 12
```

In the open tab, choose **Review changes…** → **Choose proposal file** and open the JSON file. Select **Edit JSON** to inspect it or **Preview changes** to compare. You can also drop a JSON file into the picker or select **Paste JSON**.

**Recent files** lists up to three saved copies for the current project and flow in this browser, newest first. Reopening a copy moves it to the top. Choosing a file with the same name replaces the copy. To use newer edits on disk, choose the file again. Pasted text and changes made in the JSON editor stay out of this history. **Clear list** removes only the current flow’s copies.

`apply` writes directly. It requires the ID and revision for a live project. Refresh open tabs after an external write. Direct writes have no browser undo history. Share a JSON file for review while a person is editing.

## Create a project offline

Save this array as `order.json`. IDs are local to a definition. Omit coordinates to let the editor place new steps.

```json
[
  {"op":"update_flow","flow":"main","name":"Order intake"},
  {"op":"add_block","flow":"main","id":"check","name":"Check order","icon":"split","description":"Is the address complete?"},
  {"op":"add_block","flow":"main","id":"accept","name":"Accept order","description":"Send it to fulfillment."},
  {"op":"add_block","flow":"main","id":"fix","name":"Ask for address","description":"Collect missing fields."},
  {"op":"add_arrow","flow":"main","id":"ok","source":"check","target":"accept","label":"Complete"},
  {"op":"add_arrow","flow":"main","id":"missing","source":"check","target":"fix","label":"Incomplete"},
  {"op":"add_arrow","flow":"main","id":"retry","source":"fix","target":"check","label":"Corrected"}
]
```

```sh
python3 flow.py new "Orders" --file empty.flow
python3 flow.py preview order.json --file empty.flow
python3 flow.py apply order.json --file empty.flow -o orders.flow
python3 flow.py validate --file orders.flow --strict
python3 flow.py read --file orders.flow
```

Import `orders.flow` through the project menu. For a file edit, use `-o` with a new filename or explicitly pass `--in-place` to replace the source. Keep a copy before in-place edits. Use `-` as the batch filename to read from standard input.

## Commands

Run `python3 flow.py COMMAND --help` for flags. All commands accept `--json` for structured output and `--port` for an alternate local server. Omit `--file` to work with the workspace. Reads default to the active project. Use `--id` to inspect another without switching the active project.

| Command | Result |
| --- | --- |
| `new NAME` | Create and activate a project, or write a new archive with `--file`. |
| `read` | Compact outline. `--flow ID` scopes it. `--details` adds descriptions. `--json` provides the complete project or selected definition with IDs and coordinates. |
| `validate` | Check structure and list design issues. `--strict` exits 1 on warnings. Invalid input or a revision conflict exits 2. |
| `preview BATCH` | Show the actual diff including automatic exits, cascading removals and warnings. No write. |
| `propose BATCH` | Stage for API clients with `--id N --revision R`. |
| `apply BATCH` | Apply atomically to a workspace revision, or write an archive. |
| `layout` | Preview all definitions or just `--flow ID`. Add `--propose` or `--apply` to stage or commit. |

In an outline, `Miss → Ask scanner @service [request] [e2]` means that arrow `e2` leads to placement `request` of the reusable definition `service`. Each definition appears once, including recursive references. The outline is a reading format. Use JSON operations for changes.

## Operation reference

A batch is a nonempty JSON array. Each object has `op`. Include `flow` for the definition ID except for project renaming and whole-project layout. Block and arrow operations require `id`. Choose stable IDs of 1–64 letters from A–Z or a–z, digits, underscores or hyphens.

| Operation | Fields and behavior |
| --- | --- |
| `rename_project` | `name` |
| `add_flow`, `update_flow` | `name`, `description`, `icon`. Name required on creation. All uses share the definition. |
| `remove_flow` | Remove outstanding references in the same batch. The main definition must remain. |
| `add_block`, `update_block` | Atomic steps use `name`, `description`, `icon`. A new step needs a name. A reusable placement uses `ref` instead. Both support `x` and `y`. On creation, supply both coordinates or omit both. |
| `remove_block` | Remove one placement and its incident arrows. Referenced definitions remain. |
| `add_arrow`, `update_arrow` | `source`, `target`, `label`, `description`. Both endpoint IDs are required on creation. Editing an automatic exit makes it explicit. |
| `remove_arrow` | Remove an explicit branch. Use `set_entry` for the start and add an outgoing branch to replace an automatic exit. |
| `set_entry` | `target` identifies the first step. |
| `layout` | Arrange the selected definition, or all existing definitions if `flow` is omitted. Resets the affected saved views and returns Entry and End to automatic positioning. |

Operations run in order. Layout runs on the final graph. New definitions receive Entry and End automatically. The first step becomes the default start. A step with no outgoing arrow gets an automatic exit. Existing step positions stay fixed unless explicitly moved or rearranged. The layout uses columns, reserves room for branches and handles loops. Dense diagrams can still need manual adjustment. The preview map shows collapsed cards. Use the list to inspect exact labels and field values.

The validator rejects dangling references, invalid endpoints, bad IDs, unsupported fields and malformed data. Design warnings cover unreachable steps, missing descriptions, unused or empty definitions, recursive references and steps without a path to End. These checks cannot determine whether your business rules are correct. Supported icon IDs are listed in [project.py](../flow_designer/project.py).

## Local HTTP API

The loopback server accepts JSON. Read `GET /api/workspace` for the active project, ID and revision, or `POST /api/read` with `{"id":3}` to read a specific project. For a batch send only the project key and operations.

```json
{
  "id": 3,
  "revision": 12,
  "operations": [
    {"op":"update_arrow","flow":"service","id":"e6","label":"Reply timeout"}
  ]
}
```

- `POST /api/preview` returns the candidate project, changes, issues, ID and unchanged revision.
- `POST /api/propose` stages the batch and returns the diff and issues. `POST /api/proposal` takes ID and revision and returns the current operations or null. Each project holds one pending API proposal until the next save. The browser picker uses files independently of this API.
- `POST /api/patch` validates and commits the whole batch in one transaction. It returns the ID, revision, changes and issues. A no-op keeps the revision.
- `POST /api/text` takes ID, revision, optional `flow` and optional boolean `details`. It returns the outline under `text`.

Each change includes the flow, kind, ID, action, and before/after values. Modified records include only changed fields. Invalid batches return HTTP 400. Stale revisions return HTTP 409. Neither writes a partial project.
