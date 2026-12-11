# Tasks: the info sheet of a flex series

A draft until the proposal is approved. In order. Tick each task when it is done and checked.

- [ ] Parser: `seriesSheet` in `readScoreLayout`; `parse` drops the sheet's instruments and a title that only names the series; `classifyPage` keeps it `overview` (proof: `score.test.ts` and `parse.test.ts`, with made-up text of a Flex-7 sheet, a Flex 4 sheet, a Flex-Band list and a flex score)
- [ ] Core: the sheet does not count as the set's instrument list (proof: `analyze-stage.test.ts`)
- [ ] Core: a sheet between a cover and its parts joins that song (proof: `group-pages.test.ts`)
- [ ] Replay on every stored page, old parser against new: only the 4 sheets change (proof: `parse-diff.mts`)
- [ ] Replay on every stored batch: only the two batches with Flex-7 sheets change (proof: `compare-grouping.mts` with `--old-evidence`)
- [ ] Row AE in the diagnose skill's list of weak spots is updated

Always last:

- [ ] Tests, typecheck and lint pass
- [ ] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [ ] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-flex-series-sheets/`, status `done`
