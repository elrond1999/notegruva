# Tasks: flex parts know their part number

In order. Tick each task when it is done and checked.

- [x] Parser: read `part` from a page's header (proof: `instruments.test.ts`, with every printed form in the delta, and a flex score that gives none)
- [x] Parser: "Part 1, Bb" with a comma gives its key
- [x] Parser: the number of parts on a flex score and on a series info sheet (proof: `score.test.ts`)
- [x] Core: decide if the set is a flex set, take `part` off when it is not, and give later pages their part (proof: `analyze-stage.test.ts`)
- [x] Web: `part` in every voice identity. Search for every place that builds an id from name, key, number and clef (proof: `voice-slot`, `expected-variants`, `match-expected`, `voice-names`, `rescan-list` and `voice-dedupe` tests; a voice with no part gives the same id as before)
- [x] Web: a page put on a voice by hand takes that voice's part, and one taken off it loses it
- [x] Web: missing parts, the status and the "Ingen oversiktsside" warning (proof: `voice-validation-summary.test.ts`)
- [x] Web: the voice table and the page viewer grouped by part (proof: Ladle stories and screenshots with `preview-ui`)
- [x] Archive: flex sheets go under "Part N in key" with the instrument in the file name (proof: `voice-label`, `voice-match`, `voice-plan` and `notefil-plan` tests; *Carol Of The Bells*, already in the archive, plans no new files)
- [x] Archive: two files under one part voice are both found again on the next sync (proof: `flex-voices.test.ts`)
- [ ] Archive: one live upload of a flex set, when the owner approves it (after the deploy)
- [x] Replay on every stored set, old code against new: only the 12 flex sets change, and the 10 mixed voices are split
- [x] The diagnose skill's list of weak spots is updated (rows D, AE and AH)

Always last:

- [x] Tests, typecheck and lint pass
- [x] `delta.md` is applied to `docs/use-cases.md`, `docs/spec/` and `docs/specs/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-flex-parts/`, status `done`
