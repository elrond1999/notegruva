# Tasks: Running titles place a page

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] `runningTitles` in core reads a page's running titles from its OCR lines: the lines in the top 10% and below `FOOTER_BAND` that print a page number at their start or end, number removed, kept when `usableTitle` accepts the rest (proof: `packages/core/src/pipeline/running-titles.test.ts`)
- [x] `PageEvidence.runningTitles`, and in `groupPages`: a loose page joins the one song its running titles name (proof: `group-pages.test.ts`, *running titles*)
- [x] A page from an earlier batch joins a group by running title (proof: `group-pages.test.ts`)
- [x] A page in a song by scan order alone leaves for the song its running titles name (proof: `group-pages.test.ts`)
- [x] A running title never starts a song, names a group, confirms a title page, cuts a file or widens the span (proof: `group-pages.test.ts`)
- [x] `suggestSetsForStagedPages` suggests a set by a running title, only when the running titles match one set (proof: `staging-match.test.ts`)
- [x] The web app reads running titles with the rest of a page's evidence and hands them to grouping and to the suggestions (`lib/staged-page-evidence.ts`, `lib/ingest-grouping.ts`, `lib/staging-area.ts`; proof: typecheck and the web tests)
- [x] `replay-batch-grouping.mts` saves and prints running titles; `compare-grouping.mts` shows them with `--detail`; `save-batches.mts` builds the saved batches from one `prod-sql.sh` export
- [x] Replay every saved batch, old code against new: list every page that moves, by song title. No page that was right before is wrong after (proof: `.claude/skills/diagnose/compare-grouping.mts` on 33 batches, 6,888 pages: 84 pages move, each to the song its running title prints; 21 of 313 earlier unsorted pages join a song; the list is in the spec, *Running titles*)
- [x] The grouping evaluation (`eval-sftp-grouping.mts`) is no worse than on `main` (run offline on the 101 note sets of the export, 4 pages a file, 5 sets a batch: 63 exact, 30 split, 17 merged before; 65, 29 and 15 after)
- [x] Review notes kept for the decisions in the proposal, the four from the build included

Always last:

- [x] Tests, typecheck and lint pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
