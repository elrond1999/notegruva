/**
 * A throwaway Postgres for running the app against something other than the
 * production database (local dev points at prod by default; see
 * .claude/skills/dev-env/SKILL.md). Starts the same ephemeral cluster the DB
 * tests use, creates the schema, prints the connection string, and keeps the
 * cluster alive until Ctrl-C, when its data directory is deleted.
 *
 *   pnpm dev:db                                   # prints DATABASE_URL=postgresql://...
 *   DATABASE_URL=<that> DEFAULT_STORAGE_MODE=local pnpm --filter @notegruva/web run dev
 *
 * The app uses node-postgres everywhere, so it just connects. Set DEFAULT_STORAGE_MODE=local too,
 * or the pages' blobs still go to the production bucket.
 */
import pg from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import * as schema from "../src/db/schema.js"
import { syncSchema } from "../src/instrumentation.js"
import { pgBinariesAvailable, startEphemeralPg } from "../src/test/pg-cluster.js"
import { applyMigrations } from "../src/test/pg-global-setup.js"

if (!(await pgBinariesAvailable())) {
  console.error("initdb/pg_ctl are not on PATH (brew install postgresql@14)")
  process.exit(1)
}

const cluster = await startEphemeralPg()
const client = new pg.Client({ connectionString: cluster.url })
await client.connect()
try {
  await applyMigrations(client)
  await syncSchema(drizzle(client, { schema }))
} finally {
  await client.end()
}

console.log(`DATABASE_URL=${cluster.url}`)
console.log("Throwaway database up. Ctrl-C stops it and deletes its data.")

const stop = () => {
  void cluster.stop().then(() => process.exit(0))
}
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
// A pending promise alone does not keep Node alive (it exits with code 13,
// "unsettled top-level await", and leaves the postmaster running); a timer does.
setInterval(() => undefined, 60_000)
