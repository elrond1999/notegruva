# Tasks: Calmer progress polling on the set's page

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] Server read `readNoteSetProgress` in `lib/note-set-progress.ts`: set status, meta, page count, a light row per unfinished page, a full row with signed image links per finished page; replaces the `getFileStatuses` / `getNoteSetStatus` actions (proof: `lib/note-set-progress.db.test.ts`, `lib/stored-extract.db.test.ts`)
- [x] Route `POST /api/ingest/progress` with the org check (proof: same DB test through the route's reader, typecheck)
- [x] Pure rules in `progress-poll-model.ts`: delay (3 s for a minute, then 10 s), when to render the page again, which tracked pages the server's copy replaces (proof: `progress-poll-model.test.ts`)
- [x] One loop in `use-note-set-state.ts`, paused in a hidden tab; the resume loop and the browser re-kick removed from `note-set-detail.tsx`
- [x] Hidden tabs: `AutoRefresh` waits while hidden; the activity pill polls every 10 s while work runs
- [x] Checked in the running app: a re-read of a local set shows progress, the page renders again only on new pages and phase changes, a hidden tab sends nothing (proof: in the browser pane on a seeded local set: one progress request every 3 s for the first minute, then every 10 s; finished pages showed with no page render; two new pages gave one render; a phase change one render; "done" one render and the loop stopped; a hidden tab sent nothing for 20 s and polled once on being shown)

Always last:

- [x] Tests and typecheck pass (the repo has no lint step)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
