# Tasks: Archive files in the order the app shows

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] The upload loads each page's stored analysis with its row (`selectIngestFileRows`, `loadIngestFiles`) (proof: `ingest-files.db.test.ts`)
- [x] `planNotefils` sorts each voice with `sortPagesInPart` and keeps the score in scan order (proof: `notefil-plan.test.ts`)
- [x] A voice recorded in scan order is `changed` once its shown order differs, and `unchanged` when it does not (proof: `notefil-plan.test.ts`)
- [x] On the production library the plan's order is the shown order for every voice (proof: `.claude/skills/diagnose/archive-order.mts`, read-only: 739 of 739 voices with two pages or more on 2026-12-15)
- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md`, `docs/spec/` and `docs/specs/third-party-ingest-styreportalen.md`

Before the merge (see *Decisions*: this ships after `song-book-page-order`):

- [x] `song-book-page-order` is merged and deployed (PR 61, 2026-12-15)
- [x] The branch is rebased on `origin/main`; tests and typecheck pass again; with the hints an Analyse would write, "18 Christmas Songs" is shown in scan order (proof: `page-order.mts --reread`, 0 of 9 voices differ)
- [x] "18 Christmas Songs" is analysed again in production, and `archive-order.mts --titles` no longer lists it (2026-12-15: 104 voices in 14 sets are left, as the proposal counted)

Always last:

- [x] Folder moved to `docs/changes/archive/2026-12-15-archive-page-order/`, status `done`
