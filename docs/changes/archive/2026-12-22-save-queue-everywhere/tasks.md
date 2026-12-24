# Tasks: One save queue for the whole app, that tries again

In order. Tick each task when it is done and checked.

- [x] The queue as a pure model for the whole tab: views, patches, retry, give up, hold, errors with a subject (proof: `save-queue.test.ts`)
- [x] What counts as no answer (proof: `no-answer-error.test.ts`), and a readable message when production hides the real one (proof: `error-message.test.ts`)
- [x] The moves are safe to run twice: `lib/move-once.ts`, one transaction, ids from the browser (proof: `save-queue-actions.db.test.ts`, and the DB tests for moves, splits and the staging area)
- [x] The indicator: "Prøver igjen …", in the top bar on other pages, an error that names and links its set (proof: Storybook stories, screenshots)
- [x] The set's page and its lightbox on the queue; verdicts and version picks show on the page when the lightbox closes (proof: `set-view-patches.test.ts`, `lightbox/version-pick-check.mjs`)
- [x] *Usorterte sider* on the queue (proof: `staging-patches.test.ts`, Storybook story)
- [x] Steps that build on the changes wait for them (`afterSaves`)
- [x] A save never raises the splash (proof: `cold-start-rules.test.ts`)
- [x] The whole in a browser, with a slow, a silent and a refusing server (proof: `lightbox/save-queue-check.mjs`)

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
