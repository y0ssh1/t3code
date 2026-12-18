# Mail review

This eval runs the Gmail watch against synthetic messages through the same isolated Codex reviewer the app uses. It checks whether the reviewer can distinguish a request to another party from one addressed to the mailbox owner by name on Cc or directly in To. It never connects to Gmail or saves to a watch.

From `evals/`, use an installed Codex CLI and a model available to that login.

```sh
pnpm mail-review --model <model> --case copied-request --samples 1 --out runs/mail-smoke
pnpm mail-review --model <model> --out runs/mail-before
pnpm mail-review --model <model> --out runs/mail-after --baseline runs/mail-before/results.json
```

The default is three samples per message, one short model call per sample billed to the configured account. The summary reports tokens and counts by case. A case fails if at least half the samples miss the expected decision. Check the proposed actions in `results.json` for the correct owner. A scheduled follow-up also counts as a failure for a copy that needs no action.

Add synthetic headers, an excerpt and the expected decision to `cases.ts`. Include a control that should still trigger a finding. Use `--case` with comma-separated IDs to select a subset.
