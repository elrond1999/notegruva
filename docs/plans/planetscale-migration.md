# Move the database from Neon to PlanetScale

Decided 2026-11-16. Production Postgres runs on Neon in a Vercel-managed org,
and the owner is leaving Vercel. Neon cannot move a project out of a
Vercel-managed org, so we copy the data to PlanetScale Postgres, created and
billed through Cloudflare.

The code is ready: the app talks to Postgres through node-postgres (`pg`), with
no Neon-specific code (`apps/web/src/db/index.ts`). The move is a data copy and
a new `DATABASE_URL`.

## Steps

1. **Deploy the driver change first** and check production still works on
   Neon. This separates "new driver" from "new database".
2. **Create the database** in the Cloudflare dashboard: Storage & databases →
   Postgres & MySQL (Hyperdrive) → Create PlanetScale database. Engine
   Postgres, single node. Region: `eu-central-1` (Frankfurt, same as Neon
   today and as the data processing agreement says). PlanetScale has no
   Stockholm region (checked 2026-11-16); the other EU options are no closer
   to the Fly app in `arn`. Use the same major Postgres version as Neon (`select version()`).
   The cluster is **shared by all of the owner's projects** (decided
   2026-11-16, to pay one cluster fee): name it generally (e.g. `shared`), and
   if it already exists, skip creating it.
   The first time, Cloudflare asks to activate PlanetScale billing (usage
   based, on the Cloudflare card) and then PlanetScale shows an OAuth page for
   `hyperdrive-production`: tick the PlanetScale org and authorize. It can
   manage branch passwords, not read data. A Hyperdrive config is optional:
   the app runs on Fly and connects directly.
   The create form defaults to `us-east-1` and "Primary + multi-replica"
   (PS-5, $15/month, 2026-11-16): change the region, and pick **Single node**
   for about a third of that. PS-5 is 1/16 vCPU and 512 MB, a quarter of
   Neon's smallest size; move up to PS-10 if a full 8-worker batch is slow.
3. **Give Notegruva its own database and role** in the shared cluster:
make a `notegruva` role in the PlanetScale dashboard
   **without** inherited roles like `pg_read_all_data` / `pg_write_all_data`
   (those reach every database in the cluster; the "User-defined role" form
   ticks both by default, so untick them; leave `pg_strict` query safety off
   until the app is tested with it). Then connect as the admin: make a
   "Default role" in the dashboard (it logs in as `postgres`, which is not a
   superuser) and use `dbname=postgres` (`shared` is the cluster, not a
   database). `postgres` cannot `GRANT` or `OWNER` a dashboard-made role (no
   ADMIN option), so `postgres` owns the database and the role gets rights in it
   (done 2026-11-16):
   ```sql
   CREATE DATABASE notegruva;
   REVOKE CONNECT ON DATABASE notegruva FROM PUBLIC;
   GRANT CONNECT, CREATE, TEMP ON DATABASE notegruva TO <role>;
   \c notegruva
   GRANT USAGE, CREATE ON SCHEMA public TO <role>;
   ```
   Paste `\c` on its own line: psql reads the rest of the line as its arguments.
   `<role>` is the Postgres name, not the dashboard name: the dashboard shows
   a username like `pscale_api_xxxx.yyyy`, where the part after the dot routes
   to the branch. Check the real name with `\du` in psql.
   The role's password is shown only once: save it in 1Password, never in chat.
   Restore as the `notegruva` role, so it owns every table. Note two URLs for that role and database:
   - direct, port `5432`: for `pg_restore` and `psql`. These libpq tools need
     `sslmode=verify-full sslrootcert=system`, or they look for
     `~/.postgresql/root.crt` and fail.
   - pooled, port `6432` (PgBouncer): for the app. Add `?sslmode=verify-full`.
     Do not add `sslrootcert=system`: node-postgres reads `sslrootcert` as a
     file path.
   **Trial copy first**, while the app still runs: do step 5 now to find
   permission or version problems with no downtime. Load the URLs with
   `read -rs NEON_DIRECT_URL && export NEON_DIRECT_URL` so they stay out of
   the shell history and the screen. At the real switch, restore again with
   `--clean --if-exists`.
4. **Stop writes.** Stop every machine of the web app (`fly machines list`,
   then `fly machine stop <id>`) and of `notegruva-sftp`. Run
   `fly machine cordon <id>` on the web and sftp machines first: they have
   `auto_start_machines`, so a request would wake them. `uncordon` after.
   Set the new secret with `fly secrets set --stage` so nothing restarts early. Printers retry, and
   email waits in Cloudflare's queue for a while, so a short window is fine.
5. **Copy the data.** First prove the target URL is the project role and
   database: `psql "$URL" -Atc "select current_user, current_database()"` must
   print the `pscale_api_...` role and `notegruva`. On 2026-11-16 the first
   switch used the admin URL by mistake, so the data landed in the `postgres`
   database and the app ran as admin; it had to be moved again. Use Neon's direct (non-`-pooler`) host, and a `pg_dump`
   at least as new as the server. Neon runs Postgres 17.12 and the database
   is 30 MB (2026-11-16), so the copy takes seconds; the Homebrew `pg_dump`
   is 14, so `brew install postgresql@18` first:
   ```sh
   pg_dump --format=custom --no-owner --no-acl "$NEON_DIRECT_URL" -f notegruva.dump
   pg_restore --no-owner --no-acl --dbname "$PLANETSCALE_DIRECT_URL" notegruva.dump
   ```
   Restoring a dump taken from a PlanetScale database shows two harmless
   errors: `schema "pscale_extensions" already exists` and `must be owner of
   extension hypopg`. PlanetScale puts that schema in every database.
6. **Compare row counts** of every table on both sides (exact counts, all
   schemas):
   ```sh
   Q="select table_schema||'.'||table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I', table_schema, table_name), false, true, '')))[1]::text from information_schema.tables where table_type='BASE TABLE' and table_schema not in ('pg_catalog','information_schema') order by 1"
   diff <(psql "$NEON_DIRECT_URL" -Atc "$Q") <(psql "$PS_URL" -Atc "$Q")
   ```
   Trial copy done 2026-11-16 (restore had no errors). The Neon password was
   shown in a chat that day: reset it in Neon right after the switch.
7. **Switch:** `fly secrets set --stage DATABASE_URL='<pooled 6432 URL>'`,
   then `fly secrets deploy -a notegruva` (updates every machine; stopped ones
   stay stopped). Uncordon, start the web machine and `notegruva-sftp`.
   Switched 2026-11-16 at 13:04 UTC.
8. **Check:** the boot log has no "direct (non-pooled)" warning, the home page
   lists note sets, and one test upload goes through.
9. **Paperwork in the same PR as the switch:** the sub-processor list in
   `apps/web/src/lib/agreement.ts` (Neon, Inc. → PlanetScale), the
   `privacy-docs` skill's vendor table, and `docs/spec.md` → *Technology*.
   The sub-processor change touches the data processing agreement, so the
   owner reviews that text.
10. **After a week with no problems**, remove the Neon integration in Vercel
    (Integrations → Neon Database). That deletes the old database, so keep the
    `notegruva.dump` file until then.

## Notes

- PlanetScale bills daily while the database exists, whether it is used or not
  (about $5/month for a single node). No more cost from timers keeping the
  database awake.
- Everything runs through PgBouncer in transaction mode: keep advisory locks
  transaction-scoped (`pg_advisory_xact_lock`) and don't rely on session state.
- Sources: https://developers.cloudflare.com/changelog/post/2026-06-18-planetscale-databases-cloudflare-billing/ ,
  https://planetscale.com/docs/postgres/connecting/pgbouncer
- Backups (checked 2026-11-16): PlanetScale's default is a backup every 12
  hours, kept 2 days, with point-in-time restore inside those 2 days. Neon
  Launch gave 7 days. Added 2026-11-16: a weekly backup kept 4 weeks
  (schedule `s7d4w`), on top of the fixed 12-hour / 2-day one. Longer
  retention costs a little extra, tiny at 30 MB.
  Source: https://planetscale.com/docs/postgres/backups
- The shared cluster (`shared`, PS-5, eu-central-1, Postgres 18.7, created
  2026-11-16) allows 400 PgBouncer client connections and 25 direct ones.
  The fleet's ~100 pooled connections fit; direct (5432) is for restores and
  admin only.
