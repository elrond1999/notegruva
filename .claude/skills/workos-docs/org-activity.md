# Which orgs are active (demo follow-up)

Written 2026-12-11. Two sources, joined on the org id:

1. **Who exists**: `demo-orgs.mts` beside this file (read-only, run line in its
   header). The database alone is not enough: a demo that never made a note set
   has no row in any table, so it is missing there. Three of six were.
2. **What they did**: `.claude/skills/diagnose/prod-sql.sh` with a `select`
   grouped by `org_id`: `note_sets` (count, `last_opened_at`, `approved_at`),
   `files` through `note_sets` (pages), `ingest_batches`, and `manual_actions`
   (what a person did by hand, in order, with the values they typed).

Reading it:

- `last_sign_in_at` is the last login, not the last visit. Sessions live long, so
  an active member can show a weeks-old sign-in. Use `last_opened_at` and
  `manual_actions.created_at`.
- `org_usage.note_sets_created` at 3 means the demo is full: they can not upload
  another batch, so silence after that may be our limit and not lost interest.
- Look at the result they got, not only the counts: `voice_summary` (`unplaced`
  next to `found`), titles, and `files.duplicate_of_id`. Compare the titles in
  `manual_actions.after` with `note_sets.title` to see whether a typed value stuck.
- `stage_runs.result` for stage `extract` shows if OCR read words or noise.

The repo is public: never write band names, emails or org ids from this here.
