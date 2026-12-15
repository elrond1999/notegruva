# Tasks: Song books: page order and missing songs

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one. One PR holds both steps
(the owner, 2026-12-15).

## Step 1: page order

- [x] `songNumbers` in `packages/parser/src/movement.ts`: the heading shape of the delta, exported from the parser (proof: `packages/parser/src/movement.test.ts`, with "16. 0 Tannenbaum", "7. Jingle Bells", "3. Bass Clarinet", "1. Solo p sub.", "2. e", "17. mai", a heading in the footer)
- [x] `barNumberHint` leaves out a number after "=", with or without a space (proof: `packages/parser/src/footer.test.ts`, with "= 92", "=92", "Andante = 84", ". = 116", and a plain bar number that still counts)
- [x] The analyze stage reads `songs` into `PageOrderHints` and `persistAnalyzeResults` stores it, keeping the `manual` mark (proof: `packages/core/src/pipeline/stages/analyze-stage.test.ts` and the web test of `run-analyze.ts`)
- [x] `sortPagesInPart` in `apps/web/src/lib/page-order.ts`: the song rule with its three-page test, and the rules that only some pages can answer (proof: `apps/web/src/lib/page-order.test.ts`: the pages of "18 Christmas Songs" as hints only, a voice with two numbered pages, a page with no number between numbered ones, a dragged voice, a printed page number that wins, and the same result from every input order)
- [x] The page viewer's strip places an ignored page with `sortPagesInPart`; `comparePagesInPart` goes (proof: the test of `lightbox-strip-model.ts`)
- [x] `PageEntry.analysis.pageOrder` in `apps/web/src/app/_components/types.ts` gets `songs`
- [x] Score the rules with `page-order-pairs.mts` (diagnose skill), the "re-read" line before and after: no fewer than 791 of 831 pairs right, and no voice whose order depends on the input order

## Step 2: missing songs

- [x] `missingSongs` and `songRangeText` in `voice-completeness.ts`, pure (proof: `voice-completeness.test.ts`: a voice with 1 page of 11, a leading gap in a two-voice set, one heading missed in the middle of a page, a lost one-song page, a page with no number read, a number only one voice reads, a set that is no song book)
- [x] `computeVoiceValidationSummary` sets `InstrumentRow.missingSongs` and counts the voice as short; the score row is left out on both sides (proof: `voice-validation-summary.test.ts`)
- [x] The voice table's row prints "kan mangle sang 1 til 16" (proof: a Ladle story of the row, `preview-ui` skill)

## Both steps

- [x] Replay on production text: `song-number-census.mts` and `page-order.mts` (diagnose skill) read the new rule; the two song books come out as the proposal says, the warning flags the two voices of the proposal and no other, and the voices that change outside the song books are listed, old order beside new, for the owner before merge
- [x] Update the diagnose skill's section "Pages of a voice in the wrong order": the new hint (`s5` in a cell), and drop the notes this change makes untrue
- [ ] After deploy: replay the analysis of "18 Christmas Songs" and "12 Easy Christmas Songs" (diagnose skill), then **Kjør på nytt → Analyse** on both; check the order with `page-order.mts` and that the two flute rows say what the proposal says

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md`, `docs/spec/note-set-status.md` and the index `docs/spec.md`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
