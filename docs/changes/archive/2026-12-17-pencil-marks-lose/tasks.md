# Tasks: Pencil marks lose canonical

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] Spike on *Christmas Joy*: pencil measured from pixel statistics only (no page opened), measure and margin in *Decisions* and `delta.md`. Kept out of the PR.
- [x] `packages/image`: `measurePencil` / `pencilStrokePixels` (proof: `packages/image/src/pencil.test.ts`, synthetic images)
- [x] Store the measure per page: `files.pencil_marks`, set by the worker in `process-and-store.ts`; column in the delta for `docs/spec/storage-and-database.md` (proof: `original-scan-flow.pixel.db.test.ts`)
- [x] Backfill for pages stored before the column: `pnpm ops backfill-pencil-marks`, dry run by default (proof: `pencil-backfill.db.test.ts`)
- [x] `run-dedupe.ts` / `dedupe-inputs.ts`: the rank after the clipped-copy rank, head to head with the margin, the loser hands over its place once (proof: `pencil-copy.test.ts`, `dedupe-inputs.test.ts`, `run-dedupe.db.test.ts`)
- [x] `voice-dedupe-stage.ts`: the same rank for a slot's primary (proof: `voice-dedupe-stage.test.ts`)
- [x] Replay *Christmas Joy* (`replay-dedupe.mts`, `replay-voice-dedupe.mts` with `--pencil`): 4 pages switch to their clean copy, nothing else moves. A count across production waits for the backfill.

After the deploy (not a gate for the merge):

- The operator runs `pnpm ops backfill-pencil-marks --execute`, then Analyse on *Christmas Joy*, and checks the 4 pages in the app (the owner).

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
