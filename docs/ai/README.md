# Editing Flow Designer graphs with an AI agent

Start with what should happen on the diagram. Identify which path should change, which paths should stay the same, and whether the user wants a review file or a saved result. Flow Designer diagrams describe behavior. Editing a diagram does not implement the system it depicts.

| If you need to… | Read |
| --- | --- |
| Turn “add a retry” or “move these together” into edits | [Request guide](requests.md) |
| See real IDs, complete batches and expected diffs | [FileGuard examples](examples.md) |
| Look up flags, operation fields, icons or HTTP endpoints | [Automation reference](../automation.md) |
| Build a new project from scratch | [Offline creation walkthrough](../automation.md#create-a-project-offline) |

## 1. Find the right graph

Use Python 3.11+ in the repository root. Commands below use `python3`. Replace uppercase placeholders with values obtained from the project.

**Live workspace.** Run `python3 flow.py read` to get the active saved project, its numeric ID, revision and flow outline. If the local server is stopped, start `python3 designer.py` in a separate terminal. The default port is 8765. For an existing server on another port, pass `--port PORT` to each CLI command.

If the user names a different project, list names and IDs without switching the active project.

```sh
python3 -c 'from flow import request; print(request(8765, "workspace")["projects"])'
```

Pin subsequent reads to the selected ID. Use the revision returned by that project's own read. The CLI sees saved data. Unsaved browser edits can make it stale.

```sh
python3 flow.py read --id ID
python3 flow.py read --id ID --revision REV --json
python3 flow.py read --id ID --revision REV --flow FLOW_ID --details
python3 flow.py validate --id ID --revision REV --json
```

**Archive.** Use the actual input file throughout. An archive needs no server. Importing it into the browser would create a separate workspace project.

```sh
python3 flow.py read --file PATH.flow
python3 flow.py read --file PATH.flow --flow FLOW_ID --json
python3 flow.py validate --file PATH.flow --json
```

**Existing proposal.** Read its array and identify the base project. When revising an unapplied proposal, preserve its intended edits and preview the complete replacement against the original base. When it was already applied, read the current graph and produce only the additional changes.

## 2. Locate the user’s path

A full `read --json` contains `project`. A scoped read contains `flow`. In the project, `main` is the root definition. The last item of `trail` identifies the saved open flow. Its `via` can identify the block in the previous flow that the user followed. A direct Explorer visit can have no caller. The CLI does not report a transient canvas selection.

For “after the scanner” or “the second approval,” match the surrounding labels and parent path. Each definition appears once in the outline, even if several callers use it. In this line from FileGuard's **Assess file** flow,

```text
Miss → Ask scanner @service [request] [e2]
```

- `e2` is the arrow in `assess`. It leaves the preceding block, `lookup`.
- `request` is the destination block in `assess`. Its `ref` is `service`.
- `service` is the definition to inspect for changes **inside** Ask scanner.

Use the full project's `flows[].blocks[].ref` to find callers. Include the parent flow and placement ID in your notes. Follow references with a visited set to handle cycles. [Choose the correct scope](requests.md#shared-flows) before writing.

## 3. Build and preview a proposal

Use one UTF-8 JSON array for related changes, even across multiple flows. Give it a specific filename, such as `fileguard-denial-reason.json`. Keep explanations, project IDs and revisions outside the file. The picker expects the array itself. Use a fresh filename unless the user wants an existing proposal revised.

Run the command for the selected target.

```sh
python3 flow.py preview BATCH.json --id ID --revision REV --json
```

```sh
python3 flow.py preview BATCH.json --file PATH.flow --json
```

The CLI returns `changes` and `issues`. Each change names its flow, object kind, ID and action. Modified objects show only changed fields. Compare warnings to the baseline from `validate`. A valid graph can still express the wrong decision.

- Trace each affected condition from its source to the intended next step, including failure and recovery paths. Check a branch that should stay unchanged.
- Check removals, implicit exits, shared callers and unexpected coordinate or view changes. Explain differences between operation count and actual changes.
- For layout work, inspect the rendered diagram at a readable zoom. Check labels, crossings, overlapping cards and return paths. If only structural checks ran, say so.
- Exit code 2 indicates an error. Fix the named operation or resolve the target mismatch. On a stale revision, re-read the current graph and compare the affected objects before regenerating and previewing. Never just substitute a newer revision.

## 4. Deliver the correct result

**Review only.** Return the file link, project name, base revision or archive, affected flows, warnings and a short path to inspect. State that nothing was applied. In the project menu use **Review changes… → Choose proposal file → Preview changes**. **Before** and **After** are clean diagrams. **Changes** shows highlights. **Full preview** allows navigation. Recent files are browser copies, so choose the file again after changing it on disk. API staging is separate.

**Apply to the workspace.** When the user wants the saved project changed, use the exact previewed batch and revision. A CLI write has no browser undo entry. Report the returned revision and remind anyone with an open tab to refresh after preserving any unsaved work.

```sh
python3 flow.py apply BATCH.json --id ID --revision REV --json
python3 flow.py read --id ID --revision RESULT_REV --details
python3 flow.py validate --id ID --revision RESULT_REV --strict
```

**Deliver an edited archive.** Use a new output path. Check that the input has not changed since preview. Use `--in-place` only for an explicitly requested replacement. A new `.flow` archive can be opened via **Import project…**. A JSON proposal goes through **Review changes…**.

```sh
python3 flow.py apply BATCH.json --file PATH.flow -o RESULT.flow
python3 flow.py read --file RESULT.flow --details
python3 flow.py validate --file RESULT.flow --strict
```

Compare the saved result to the preview. Strict validation exits 1 on warnings. Check which warnings predate the change before editing anything else.
