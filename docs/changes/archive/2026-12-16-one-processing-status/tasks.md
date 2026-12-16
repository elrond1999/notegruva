# Tasks: One status while a note set is processed, the same everywhere

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] The four steps and their words in one place (`processingStep` in `lib/note-set-status.ts`); `noteSetStatusDetail` gives the step for a `processing` set; the failed hint says how to try again (proof: `note-set-status.test.ts`)
- [x] The status line's text and bar parts are logic with tests (`processing-progress.ts`) (proof: `processing-progress.test.ts`)
- [x] The status line shows the step, "Steg 3 av 4" and the bar; the centred panel, the failed callout and "ikke ferdig prosessert" are gone; the upload button is hidden while the set is processed (proof: `status-line` stories, shot with the `preview-ui` skill)
- [x] The pill's list and the home page row use the same words (proof: `activity-model.test.ts`, `note-set-row-view` story)
- [x] The pill, the set's page and the two list pages ask at once when another of them sees a new step (proof: `processing-steps.test.ts`)
- [x] Checked in the running app on a set being processed, read as text (no screenshot of real pages)

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
