# Delta: Delete all of one organization's data

## docs/use-cases.md

### Added: UC-11: A band stops using Notegruva (after UC-10, under *Use cases*)

> ### UC-11: A band stops using Notegruva
>
> A band that stops keeps its data for 3 months and pays only for storage in
> that time, so it can come back or ask for its notes. Then everything it left
> is deleted: its note sets and pages, the scans and PDFs behind them, its
> email log, approved senders, SFTP login and saved Styreportalen login, its
> usage and cost counts, and the organization itself in WorkOS with its
> memberships. A member who is in no other organization loses their login too.
> What the band published to Styreportalen stays there: that archive is the
> band's own.
>
> The owner does this with a script, never the app: it first shows what it
> would delete and how many bytes, and deletes only when told again.

## docs/spec/organizations.md

### Added: *Deleting an organization* (after *The data processing agreement*)

> ### Deleting an organization
>
> `pnpm ops delete-org --org <id>` lists everything the org has and deletes
> nothing; with `--execute` it deletes it (UC-11). It is an operator command
> (*Operator commands*), run from a laptop with the production `.env.local`.
>
> What belongs to the org is worked out in one place, `lib/org-data.ts`, so a
> new org-scoped table has one list to join: rows by `org_id`, rows through the
> org's note sets (`files`, `stage_runs`, `stage_timings`) and through its
> batches (`ingest_batch_documents`). Blobs are the per-page categories of the
> org's file ids, `source` of its source ids, and `email-hold` of the held files
> on its delivery rows. The script lists the bucket and keeps the keys whose id
> is one of those, so the bytes it prints are what S3 holds.
>
> The order is S3, then the database in one transaction, then WorkOS (the Vault
> object `<portal>-login-<orgId>` of each portal, the organization, and each
> member's user when that user has no other membership). Rows go only after
> every blob is gone, so a run that stops halfway is started again with the
> same flags and finds the rest. `--execute` is refused while a batch of the org
> is not `grouped` or a sync is `queued` or `running`.
>
> Not covered: blobs no row points to (counted as "unknown org" by the storage
> count), `external-debug` bundles (no org, swept after 30 days), and copies
> at vendors (backups, logs), which expire on their own schedule.

### Changed: *The data processing agreement*

Was:

> Version 0 still has placeholders (the processor's name and address, Sentry's region).

Becomes:

> Version 0 still has placeholders (the processor's name and address, Sentry's region). Section 13 says the org's data is deleted within 3 months after the agreement ends; *Deleting an organization* is how.

## apps/web/src/lib/agreement.ts (section 13, the agreement text)

Was:

> Når avtalen opphører, sletter databehandleren alle organisasjonens data, også skannede sider, innen 30 dager.

Becomes:

> Når avtalen opphører, sletter databehandleren alle organisasjonens data, også skannede sider, innen 3 måneder.

## .claude/skills/privacy-docs/SKILL.md

Was:

> - Retention: all org data deleted within 30 days after the agreement ends. `email_deliveries` rows deleted after 12 months. The 12 months is built: `lib/email-retention.ts`.

Becomes:

> - Retention: all org data deleted 3 months after the band stops (owner, 2026-12-09, stated on the marketing page). Done with `pnpm ops delete-org` (`apps/web/src/ops/commands/delete-org.ts`) (spec, *Deleting an organization*). `email_deliveries` rows deleted after 12 months: `lib/email-retention.ts`.

And the known gap `- No "delete the whole org" job.` is removed.
