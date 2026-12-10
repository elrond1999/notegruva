# Tasks: Running titles place a page

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [ ] `runningTitles` in core reads a page's running titles from its OCR lines: top 10% and below `FOOTER_BAND`, page number removed, kept when `usableTitle` accepts the line (proof: `packages/core/src/pipeline/running-titles.test.ts`)
- [ ] `PageEvidence.runningTitles`, and in `groupPages`: a loose page joins the one song its running titles name (proof: `group-pages.test.ts`, *running titles*)
- [ ] A page from an earlier batch joins a group by running title (proof: `group-pages.test.ts`)
- [ ] A page in a song by scan order alone leaves for the song its running titles name (proof: `group-pages.test.ts`)
- [ ] A running title never starts a song, names a group, confirms a title page, cuts a file or widens the span (proof: `group-pages.test.ts`)
- [ ] `suggestSetsForStagedPages` suggests a set by a running title, only when the running titles match one set (proof: `staging-match.test.ts`)
- [ ] The web app reads running titles with the rest of a page's evidence and hands them to grouping and to the suggestions (`lib/staged-page-evidence.ts`, `lib/ingest-grouping.ts`, `lib/staging-area.ts`; proof: typecheck and the web tests)
- [ ] `replay-batch-grouping.mts` saves and prints running titles; `compare-grouping.mts` shows them with `--detail`
- [ ] Replay every saved batch, old code against new: list every page that moves, by song title. No page that was right before is wrong after (proof: `.claude/skills/diagnose/compare-grouping.mts`)
- [ ] The grouping evaluation (`eval-sftp-grouping.mts`) is no worse than on `main`
- [ ] Review notes kept for the three decisions in the proposal

Always last:

- [ ] Tests, typecheck and lint pass
- [ ] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [ ] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
