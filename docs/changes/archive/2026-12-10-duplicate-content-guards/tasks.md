# Tasks: Pages with different songs or parts are never duplicates

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] Parser: `movementNumber` gives the number of a numbered title (proof: `packages/parser/src/movement.test.ts`)
- [x] Core: `page-identity.ts` reads a page's numbered titles and part lines and holds the two rules (proof: `packages/core/src/pipeline/page-identity.test.ts`)
- [x] Dedupe stage asks both rules before any match, and `buildDedupeInputs` passes `rawLines` (proof: `dedupe-stage.test.ts`, `apps/web/src/lib/dedupe-inputs.test.ts`)
- [x] Voice dedupe asks both rules in the main pass and in the cap pass, and `runVoiceDedupe` passes `rawLines` (proof: `voice-dedupe-stage.test.ts`, `apps/web/src/lib/run-analyze.db.test.ts`)
- [x] Replay both steps on the stored pages of production, before and after (`apps/web/scripts/replay-dedupe.mts`, `.claude/skills/diagnose/replay-voice-dedupe.mts`): the false marks go, no real second scan comes back as a second copy
- [x] Diagnose skill: the voice dedupe replay passes `rawLines` and marks pairs with the real rules

Always last:

- [x] Tests, typecheck and lint pass (parser 475, core 471, web 1,349 tests; `tsc` on the web app; the repo has no lint script)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
