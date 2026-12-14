# Tasks: A clipped copy loses to a whole one

In order. Tick each task when it is done and checked.

- [x] `clippedLetters` and `preferWholeCopies` in core (proof: `packages/core/src/pipeline/clipped-copy.test.ts`)
- [x] Voice dedupe re-picks each slot's primary with it (proof: `voice-dedupe-stage.test.ts`)
- [x] `run-dedupe.ts` re-picks after `settleMarkedPages`, hands over like a cut page (proof: a test of the pure step)
- [x] Replay on *Highlights From GREASE* and on all of production (`replay-dedupe.mts`, `replay-voice-dedupe.mts`, `twin-clip.mts`)

Always last:

- [x] Tests and typecheck pass (the repo has no lint script)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
- [ ] Sweep: dry run on every set, then re-run the sets that change
