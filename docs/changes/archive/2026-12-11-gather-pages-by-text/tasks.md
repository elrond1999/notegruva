# Tasks: Tap a text on a page to gather the song's pages, behind a flag

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] Extract stores where a line starts and ends, the image's size, and where a margin line stands (proof: `margin-lines.pixel.test.ts`, `extract-stage.pixel.test.ts`)
- [x] The match, the song count and the second confirmation, pure (proof: `packages/core/src/pipeline/text-gather.test.ts`)
- [x] Flag `gather`, table `page_gathers`, the org's data list (proof: `org-data.db.test.ts`)
- [x] Counting, moving and undoing on the server (proof: `apps/web/src/lib/text-gather.db.test.ts`)
- [x] The marks, the tap and the panel in the lightbox (proof: `text-gather-model.test.ts`, `lightbox/text-gather-check.mjs` on the real lightbox)
- [x] **Angre** on the set's page and the staging area's message (proof: Storybook, the DB tests)
- [x] `pnpm ops read-margins` for pages read before margin text was stored (proof: `margin-read.db.test.ts`)
- [x] The time of a count measured on the largest organization, read only

Always last:

- [x] Tests and typecheck pass (the repo has no lint step)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
