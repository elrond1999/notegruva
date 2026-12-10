# Tasks: A credit line names no part

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] Parser: `isSectionCredit` skips a section credit as a label and keeps the line used (proof: `packages/parser/src/instruments.test.ts`, `packages/parser/src/parse.test.ts`)
- [x] Parser: `tenor drums` and `synthesizer` in the dictionary and the groups, "synth" as a whole-word alias (proof: `packages/parser/src/instruments.test.ts`, `packages/parser/src/groups.test.ts`)
- [x] Core: a drumline page labelled "Snare" under a credit line gets the voice snare drum, and a "Quint Toms" page is no cover (proof: `packages/core/src/pipeline/stages/analyze-stage.test.ts`)
- [x] Replay on the stored pages of production, before and after (`parse-diff.mts --labels`, `replay-voice-dedupe.mts`, `apps/web/scripts/replay-dedupe.mts`): the 9 wrong links go, no real second scan comes back as a second copy, the dedupe stage does not change (voice dedupe 1,033 pairs before, 1,026 after; dedupe stage 1,981 both times; 22 pages get another label)
- [x] Diagnose skill: the note on the percussion links says the rule is built

Always last:

- [x] Tests, typecheck and lint pass (parser 487, core 472, web 1,349 tests; `tsc` on the web app; the repo has no lint script)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
