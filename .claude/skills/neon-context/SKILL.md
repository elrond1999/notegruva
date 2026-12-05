---
name: neon-context
description: The OLD prod database (prod moved to PlanetScale on 2026-11-16). Read the Neon project's compute usage (CU-hours this billing period), plan limits, and the endpoint's suspend/autoscaling state. Needs NEON_API_KEY. Use when a Neon usage alert arrives, before and after changing anything that queries on a timer, or when weighing database cost or a move to another provider.
---

# Neon (old prod database)

**Prod moved to PlanetScale on 2026-11-16** (`docs/plans/planetscale-migration.md`).
Neon stays only as a fallback copy until its integration is removed in Vercel
(about a week later); then this skill can go. The text below describes the old setup.

Prod ran on one Neon project (`sbsk-notes`), endpoint `ep-damp-scene-agk1g77a`,
region `aws-eu-central-1` (Frankfurt). The Fly app runs in `arn` (Stockholm), so
every query crosses regions. How the app connects is in `docs/spec.md` → *Database*.

## Tool

`bash .claude/skills/neon-context/neon.sh <cmd>` (read-only, curl + jq):

| cmd | shows |
|-----|-------|
| `projects` | id, name, region of every project on the key |
| `usage [id]` | CU-hours and active hours this billing period, storage |
| `endpoints [id]` | state (`active`/`idle`), `last_active`, suspend timeout, min/max CU |

Auth: `NEON_API_KEY`, a personal API key from the Neon console (Account → API
keys). Only the user has it; if it is missing, ask for it. `NEON_PROJECT_ID` is
optional (the script uses the only project when there is one).
Not yet run against the real API (no key on 2026-11-02): if a field comes back
`null`, check the response shape at https://api-docs.neon.tech/reference/getproject.

`psql` reads of prod data are a separate path (`pnpm env:pull`, see the `diagnose`
skill); auto mode may deny them.

## What costs compute (learned 2026-11-02)

- Neon bills compute for every hour the endpoint is awake (CU × hours) and
  suspends it after 5 idle minutes. Any query on a timer more often than every
  5 minutes keeps it awake all day: at the 0.25 CU minimum that is ~180 CU-hours
  a month.
- Free plan: 100 CU-hours/month per project, then compute is **suspended** (app
  down) until the next period. Launch: $0.106/CU-hour, no minimum
  (https://neon.com/pricing).
- The cause on 2026-11-02 was the SFTP gateway's minute sweep
  (`/api/ingest/sftp/sweep`). It now backs off to 30 min when idle; see
  `docs/spec.md` → *The sweep* → *Backing off when idle*.
- Other timers that query while a tab is open: the activity pill (`/api/activity`, 3 s while anything runs / 30 s)
  and note-set status polls (3 s). They stop when tabs close.
- To check a fix: `endpoints` should show `idle` most of the night, and
  `usage` should grow slowly between uploads.

## Alternatives weighed (2026-11-02)

Stayed on Neon. Any standard Postgres is a driver swap (`neon-serverless` →
`node-postgres`, which the tests already use) plus a small data copy. SQLite
options (D1, Turso) would need a rewrite: the queue uses `FOR UPDATE SKIP
LOCKED`, advisory locks and enums.

| option | why not now | source |
|--------|-------------|--------|
| PlanetScale single-node Postgres, $5/mo | always on, fine; gains little once the sweep sleeps | https://planetscale.com/blog/5-dollar-planetscale |
| Supabase Pro, $25/mo | same result, costs more | https://supabase.com/kb/faqs/platform/database-only-cost |
| Postgres in `arn` (Fly) | lower latency, but we run backups/ops | fly.io docs (not captured) |

## Billing and the Vercel tie (learned 2026-11-16)

The Neon org is **Vercel-managed**: the plan and billing live in Vercel
(Integrations → Neon Database). The owner wants out of Vercel. Neon cannot
transfer a project out of a Vercel-managed org (not as source or target), and
there is no "disconnect" button. The only path: sign up for a Neon-managed org
directly at neon.com, create a project in the same region, `pg_dump` /
`pg_restore` with writes paused, set the new `-pooler` `DATABASE_URL` on Fly,
then remove the Vercel integration last (it deletes the old database). No code
change if staying on Neon.
Sources: https://neon.com/docs/manage/orgs-project-transfer ,
https://www.answeroverflow.com/m/1421893680494805194

## Cloudflare options (checked 2026-11-16)

Decided 2026-11-16 (owner): replace Neon with **PlanetScale Postgres billed through
Cloudflare** (since 2026-06-18, created from Cloudflare dashboard → Storage &
databases → Postgres & MySQL (Hyperdrive)). Plain Postgres with PgBouncer, so
only the driver swap above. Billed daily while the database exists.
D1 does not fit (SQLite, see above). Hyperdrive only helps code in Workers; the
app runs on Fly, so it adds nothing today.
Sources: https://developers.cloudflare.com/changelog/post/2026-06-18-planetscale-databases-cloudflare-billing/ ,
https://planetscale.com/docs/connect/cloudflare
Cutover steps: `docs/plans/planetscale-migration.md`. The app already uses node-postgres (no Neon driver).
