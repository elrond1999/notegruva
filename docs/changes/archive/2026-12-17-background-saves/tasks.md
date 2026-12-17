# Tasks: Small changes on a set save in the background

In order. Tick each task when it is done and checked.

- [x] The queue as a pure model: add, settle, fail, apply patches to the page's data, prune after a server render (proof: `background-saves.test.ts`)
- [x] `useBackgroundSaves` hook and context: runs each save, counts what is on its way, one `router.refresh()` when the last is in, `beforeunload` while any runs
- [x] "Lagrer …" indicator in the set's header, with the error state (proof: Storybook story, screenshot)
- [x] The set page lays the queue's changes over its pages and set fields, and provides the queue
- [x] Voice actions on the queue: pick a voice, clear a voice, Ny stemme, merge, remove a voice
- [x] Rescan marks on the queue: voice and score rows, the cut-scan notice
- [x] Moves on the queue: Flytt til notesett…, Flytt til nytt notesett, Flytt til usorterte (a move of every page still waits), Del opp
- [x] Lightbox actions on the queue: unlink a duplicate, page category, cover; verdict handoff and swaps counted
- [x] Suggestions, split dismiss and title fields counted in the queue
- [x] The actions behind these drop `revalidatePath` of the set page (proof: web DB tests)

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
