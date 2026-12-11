# Tasks: flex parts know their part number

A draft until the proposal is approved. Starts when `flex-series-sheets` is merged. In order.
Tick each task when it is done and checked.

- [ ] Parser: read `part` from a page's header (proof: `instruments.test.ts`, with every printed form in the delta, and a flex score that gives none)
- [ ] Parser: "Part 1, Bb" with a comma gives its key
- [ ] Parser: the number of parts on a flex score and on a series info sheet (proof: `score.test.ts`)
- [ ] Core: decide if the set is a flex set, take `part` off when it is not, and give later pages their part (proof: `analyze-stage.test.ts`)
- [ ] Web: `part` in every voice identity. Search for every place that builds an id from name, key, number and clef (proof: `voice-slot`, `expected-variants`, `match-expected`, `voice-names`, `rescan-list` and `voice-dedupe` tests; a voice with no part gives the same id as before)
- [ ] Web: a page put on a voice by hand takes that voice's part, and one taken off it loses it
- [ ] Web: missing parts, the status and the "Ingen oversiktsside" warning (proof: `voice-validation-summary.test.ts`)
- [ ] Web: the voice table and the page viewer grouped by part (proof: Ladle stories and screenshots with `preview-ui`)
- [ ] Archive: flex sheets go under "Part N in key" with the instrument in the file name (proof: `voice-label`, `voice-match`, `voice-plan` and `notefil-plan` tests; *Carol Of The Bells*, already in the archive, plans no new files)
- [ ] Archive: two files under one part voice are both found again on the next sync (proof: `notefil-plan.test.ts`, then one live upload the owner approves)
- [ ] Replay on every stored set, old code against new: only the 12 flex sets change, and the 10 mixed voices are split
- [ ] The diagnose skill's list of weak spots is updated (rows D, AE and AH)

Always last:

- [ ] Tests, typecheck and lint pass
- [ ] `delta.md` is applied to `docs/use-cases.md`, `docs/spec/` and `docs/specs/`
- [ ] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-flex-parts/`, status `done`
