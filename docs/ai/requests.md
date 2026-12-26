# Translate requests into graph edits

Start with a sentence that you can verify on the graph. For “log why we denied it before auditing,” write “On the Denied branch, capture the reason before Audit event. The Unchanged branch still goes straight to Audit event.” This identifies a specific arrow and a path to protect.

Look up all IDs on the actual target. Names can repeat. An arrow ID such as `e7` can mean something different in each flow. Treat `(flow ID, object kind, object ID)` as the address of an existing object.

## Choose the operation

| User wording | Edit to make | Check after preview |
| --- | --- | --- |
| “Rename this step” | `update_block` with only `name` for a regular step. For a shared step, first resolve the scope below. | The step ID and all connections remain intact. |
| “Explain what happens here” | If the user wants an explanation, answer in chat. To add it to the diagram, update the relevant `description`. | The short label stays readable. |
| “Call the failure arrow Timeout” | `update_arrow` with `label`. Confirm source, target and original condition. | Endpoints and sibling labels are unchanged. |
| “Send failures to Review instead” | Change the selected arrow’s `target`. Update any description that still refers to the old destination. | The condition and success path still work. Check whether the former target became unreachable. |
| “Also handle a timeout” | Add a labeled arrow to the recovery step. Add the step first if needed. | All prior outcomes still exist, including a formerly automatic success exit. |
| “Insert X between A and B” | Add X. Retarget the A → B arrow to X. Add X → B. If A is Entry, use `set_entry` for X. | The original condition stays on A → X. Other routes into B bypass X. |
| “Run X before B every time” | Find **all** incoming arrows to B, including retries and Entry. Redirect the intended arrivals through X. | Check whether a loop should repeat X or return directly to B. |
| “Remove X but keep the path” | Redirect its incoming arrows to the agreed successor, then `remove_block`. Use `set_entry` if X was first. | Removal deletes incident arrows. A bypass must be connected before removal. |
| “Start at B” | `set_entry` with B's block ID. | Old starting steps may now be unreachable. |
| “Retry once, then stop” | Show the retry decision, a return arrow and the exhausted outcome. Use separate first and final attempts if the distinction matters. | Follow one success and two successive failures. A loop label alone cannot enforce a limit. |
| “Move these together” | Add the same horizontal and vertical offsets to each selected block's current coordinates. Submit one `update_block` per block with absolute positions. | Pairwise distances stay fixed. No endpoint or unrelated block changes. |
| “Clean up this whole flow” | For geometry only, preview `{"op":"layout","flow":"FLOW_ID"}`. For wording only, update names and labels selectively. | Layout changes coordinates, resets the flow view and unpins boundaries. Omit `flow` only for a requested whole-project layout. |
| “Make this a reusable flow” | Create a definition with `add_flow`. Recreate the internal steps and arrows there. Add a parent block with `ref`, reconnect external arrows, then remove the replaced steps. | Entry, each outward outcome, and every caller still reach the intended destination. |

## Shared flows

A placement has `id`, `ref` and coordinates. Its name, icon, description and internal graph come from the referenced definition. The parent owns its incoming and outgoing arrows. Arrows cannot cross definition boundaries.

- **“Everywhere this is used.”** Edit the definition with `update_flow` or edit its internal blocks and arrows. List the callers affected, even if the diff contains only the shared definition.
- **“Only on this path.”** Change that parent arrow, insert a local step, or move the placement in its parent. If the caller is itself shared, trace back to the first distinct caller.
- **“Add behavior around one use.”** A new definition can run the extra step and then reference the existing shared flow. Point only the intended placement at the new definition with `update_block` and `ref`. [See the write-only example](examples.md#4-add-behavior-around-one-use).
- **“Give this use independent internals.”** Create a new definition and copy the intended steps and connections. Retarget only that placement. Nested references still share their definitions unless copied separately. There is no single clone operation.
- **“Remove this use.”** Remove the placement and reconnect the parent. Use `remove_flow` only to delete the definition itself, resolving all remaining references in the same batch. The main definition must remain.

If “rename Audit event here” could mean renaming both callers or giving one placement an independent identity, explain that distinction and ask which scope the user wants. If they already said “everywhere,” proceed.

## Preserve meaning and readability

- Use a short verb and object for a step, such as **Check deadline**. Put the condition on the arrow, such as **Timed out**. Use the description for context, side effects and exceptions. Match the project’s language and naming conventions.
- Include only changed fields. Use fresh IDs for additions. Prefer stable, readable IDs such as `record-timeout`. Never recycle another object's ID to make an unrelated replacement look like a rename.
- Newly added regular blocks take a name and preferably a description. A reference block takes `ref` instead of those fields. An existing block cannot switch between these two kinds through `update_block`.
- For a new step, omit both coordinates for automatic placement or supply both. Use the current row and column spacing when placing by hand. Arrow geometry, label placement, zoom and selection are outside the operation schema.
- Find Entry and End by `kind` in JSON. Their IDs can vary. Use `set_entry` to change the start. Adding an explicit outgoing branch replaces a block's automatic End arrow. If success should still reach End, make it explicit too. Editing an automatic arrow directly makes it explicit.
- Use one batch for related flows. Create definitions and steps before referring to them, rewire before removing, and put requested layout operations last. Validate the final graph with [the workflow](README.md#3-build-and-preview-a-proposal).

For supported fields and constraints, see the [operation reference](../automation.md#operation-reference). When a request needs behavior the schema cannot express, identify that limitation and distinguish an editor feature request from a change to this diagram.
