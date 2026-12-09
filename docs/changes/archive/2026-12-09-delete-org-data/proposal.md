# Delete all of one organization's data

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-09

## Why

The marketing page now promises that when a band stops, all its data is
deleted 3 months later, and the band pays only for storage until then
(owner, 2026-12-09). The billing tool says when that day comes, but nothing
does the deleting: today it would be hand-written SQL, S3 commands and clicks
in the WorkOS dashboard, easy to get half right. A heavy band leaves about
1 TB in S3 (6.8 MB per page), so a missed delete also costs money every month.

## What changes

- An operator command, `pnpm ops delete-org`, run by the owner
  from a laptop with the production `.env.local`. No UI, no automatic trigger:
  the owner starts it when the billing tool says DELETE.
- `--org <id>` alone is a dry run. It prints the org's name (from WorkOS), the
  number of rows per table, the number of S3 objects and their bytes per
  category, and what it would remove in WorkOS. It changes nothing.
- `--org <id> --execute` deletes, in this order, and prints what went:
  1. **S3**: every blob keyed by one of the org's file ids (`raw`,
     `original`, `raw-preview`, `cleaned`, `preview`), source ids (`source`),
     and held email attachments (`email-hold`, from
     `email_deliveries.held_files`). Found by listing the bucket, so the
     byte count is what S3 really holds, not what the rows think.
  2. **Database**, in one transaction: every row tied to the org. By
     `org_id`: `note_sets`, `voice_name_corrections`, `manual_actions`,
     `external_sessions`, `external_bulk_syncs`, `org_inboxes`,
     `email_deliveries`, `org_allowed_senders`, `sftp_accounts`, `org_usage`,
     `storage_usage`, `ingest_batches`, `staging_suggestion_dismissals`.
     Through the org's note sets: `files`, `stage_runs`, `stage_timings`.
     Through its batches: `ingest_batch_documents`.
  3. **WorkOS**: the Vault object of each saved portal login
     (`<portal>-login-<orgId>`), the organization (WorkOS removes its
     memberships with it), and each member's WorkOS user when that user is in
     no other organization.
- The order makes a stopped run safe to start again: S3 goes first while the
  rows still say which blobs are the org's; rows go only after every blob is
  gone; WorkOS goes last and needs nothing from our database (the Vault name
  and the org id are known from the org id alone).
- The agreement (`lib/agreement.ts`, section 13) says "innen 3 måneder"
  instead of "innen 30 dager", to match the marketing page.

## Out of scope

- An automatic job or a button in the app. One band stops rarely, and a
  person should look at the dry run before anything is deleted.
- Blobs no row points to any more (a page deleted earlier whose blob stayed).
  The storage count already lists them under "unknown org"; they can not be
  tied to a band. A sweep for them is its own change.
- `external-debug` bundles: keyed by a random id with no org, and swept
  after 30 days anyway, so none are left 3 months after the band stops.
- Copies outside our own storage: Sentry events (ids only, by rule), Fly logs,
  database backups at PlanetScale and S3 versions, which expire on the vendors'
  own schedules. Styreportalen, which the band owns.
- The written confirmation the agreement promises: the owner sends it, using
  the script's output.

## Decisions

- Improvement logs (`voice_name_corrections`, `manual_actions`) are deleted
  too. They hold no member identity, but they hold the band's OCR text, and the
  promise is "all its data". (2026-12-09)
- `stage_timings` has no `org_id` and no foreign key; its rows are found by the
  org's note set ids. (2026-12-09)
- The command refuses `--execute` while the org has a batch not yet `grouped` or a
  set with a sync `queued` or `running`, so it never deletes under a running
  worker. 3 months after a band stops there is none; if there is one, something
  is wrong and a person should look. (2026-12-09)
- Built on the `pnpm ops` tooling (dry run by default, `--execute` to write)
  rather than a hand-rolled script with `--yes`, at the owner's request. The
  tooling is its own PR, below this one in the stack. (owner, 2026-12-09)
- A member whose WorkOS user is in no other organization has the user
  deleted too, so their name and email leave WorkOS. (owner, 2026-12-09)
- The agreement's version 0 says 3 months, with no new version number: no
  org has accepted it yet. (owner, 2026-12-09)

## Open questions

None.
