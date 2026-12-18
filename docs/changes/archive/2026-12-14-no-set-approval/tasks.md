# Tasks: No set approval

In order. Tick each task when it is done and checked.

- [x] Status: `in_review` and `reviewed` replace `voices_complete` and `approved`; the input takes `unreviewedPages` and `latestApprovalAt` instead of `approvedAt`; a sync is stale after a newer page approval (proof: `note-set-status.test.ts`)
- [x] One SQL fragment for the two review aggregates, used by every list query that builds a status input (home page, header counts, batch email, files view) (proof: a DB test)
- [x] The set's page computes the same input from its pages
- [x] Remove `approveNoteSet`, `unapproveNoteSet`, `approveNoteSets`, the approval controls and the approver line
- [x] Sync gate: `NOT_APPROVED` goes; `NOT_READY` and `NOTHING_APPROVED` stay (proof: sync route and queue tests)
- [x] Remove **Last opp alle godkjente** from the home page; the selection bar uploads ticked sets that are ready
- [x] Ranking, filter chips, text gather, sort plan, music pass and manual-action logs read the new stages instead of `approved_at`
- [x] Copy: stage names and hints, batch email
- [x] Drop `note_sets.approved_at` / `approved_by`
- [x] Check in the local app: a seeded set goes from *Til gjennomgang* to *Klar til opplasting* as its pages get verdicts, and uploads with no set approval

Always last:

- [x] Tests and typecheck pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-no-set-approval/`, status `done`
