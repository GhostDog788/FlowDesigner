# Worked examples for FileGuard

Run these commands from the repository root. Each numbered example starts from the unmodified [FileGuard archive](../../examples/fileguard.flow). The preview commands are read-only. Resolve IDs again before adapting an example to a live project.

## 1. Change only an arrow label

> In Ask scanner, change “No reply” to “Reply timeout.” Keep the same destination.

Read the outgoing branches from **Scan content**. Both send and reply timeouts reach **Check deadline**. The source and original label distinguish `service/e6` from `service/e4`.

```sh
python3 flow.py read --file examples/fileguard.flow --flow service --details
printf '%s\n' '[{"op":"update_arrow","flow":"service","id":"e6","label":"Reply timeout"}]' | python3 flow.py preview - --file examples/fileguard.flow
```

Expect one modified label. The **Send timeout** and **Answered** arrows stay unchanged. The pipe is a quick check. For browser review, save the same array in a JSON file and preview that exact file.

## 2. Insert a step on a single branch

> Capture the denial reason before auditing denied opens. Leave everything else alone.

[denial-reason.json](examples/denial-reason.json) adds a local block under **Deny open**. In `open`, arrow `e7` keeps its **Denied** condition and leads to the new block. A new arrow rejoins **Audit event**. The **Unchanged** path still enters the same audit placement directly through `e8`.

```sh
python3 flow.py read --file examples/fileguard.flow --flow open --json
python3 flow.py preview docs/ai/examples/denial-reason.json --file examples/fileguard.flow
```

Expect three changes in **Inspect open**. Editing the shared `audit` definition would also affect writes. The supplied coordinates fit this drawing only.

To reverse this insertion on an archive that already contains it, first restore the original destination and then remove the new step. Removing the block also removes its outgoing arrow.

```json
[
  {"op":"update_arrow","flow":"open","id":"e7","target":"audit"},
  {"op":"remove_block","flow":"open","id":"capture-reason"}
]
```

## 3. Change all callers and preserve success

> Count failed audit publications as dropped events everywhere. Successful publication must still finish.

[fileguard-review.json](../../examples/fileguard-review.json) changes the shared definition `audit`. Two placements call it, `open/audit` and `change/log`. The existing `audit/e4` is an automatic exit from **Publish event**. Adding only a failure arrow would remove the success path.

```sh
python3 flow.py read --file examples/fileguard.flow --flow audit --json
python3 flow.py preview examples/fileguard-review.json --file examples/fileguard.flow
```

Expect three operations and four changes. One block changes, the automatic exit disappears, and two explicit arrows appear. Check **Published → End**, **Publish failed → Count drops** and the existing **Queue full → Count drops**. The caller graphs need no edits.

## 4. Add behavior around one use

> Tag write outcomes before publishing the audit event. Keep the shared publishing logic. Don't change open requests.

[write-audit.json](examples/write-audit.json) adds **Audit write**. It runs **Tag outcome** and then calls the original **Audit event**. It changes only the reference on `change/log`, preserving that placement's position, incoming arrow and exit.

```sh
python3 flow.py read --file examples/fileguard.flow --flow change --details
python3 flow.py preview docs/ai/examples/write-audit.json --file examples/fileguard.flow
```

Expect five operations and nine changes across **Track change** and **Audit write**, including generated boundaries and connections. Verify that `open/audit` still points straight to `audit`. Both **Completed** and **Uncertain** routes in **Track change** must still reach the write audit.

## 5. Review a large proposal

> Show how a policy update during a scan would affect the flow. Include the retry and denial paths. Leave it for review.

[Policy 13](../../examples/fileguard-policy-13.json) is a larger, already authored proposal. Preview it against the bundled archive.

```sh
python3 flow.py preview examples/fileguard-policy-13.json --file examples/fileguard.flow
```

Expect 102 operations and 122 changes across 12 flows. Check the shared **Check freshness** definition from both **Check cache** and **Verify reply**. Inspect the retry path and **Deny open → Explain denial** separately. The preview can show that the paths exist. It cannot execute a policy update.

## Example handoff for a review request

> I saved [denial-reason.json](examples/denial-reason.json) for FileGuard. Nothing was applied. The preview against the bundled archive showed three changes in Inspect open and no warnings. Open **Review changes… → Choose proposal file → Preview changes**. Follow **Denied → Capture reason → Audit event**. The **Unchanged** branch still goes directly to **Audit event**.

For live work, include the actual project ID and revision. Report what you verified and any remaining uncertainty.
