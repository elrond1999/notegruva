import { readdir, readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
// Default import, like src/test/db.ts: `pg` is CommonJS, and under plain Node
// ESM (tsx running scripts/dev-db.mts) its named exports are not detected.
import pg from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import * as schema from "../db/schema.js"
import { syncSchema } from "../instrumentation.js"
import { startEphemeralPg, pgBinariesAvailable, type EphemeralPg } from "./pg-cluster.js"

const MIGRATIONS_DIR = fileURLToPath(new URL("../../drizzle", import.meta.url))

// Postgres error codes for "object already exists" — tolerated so the schema
// setup is idempotent whether the DB is fresh (ephemeral) or reused (an
// externally supplied TEST_DATABASE_URL that may already be migrated).
// 42704 (undefined object) too: a migration may alter a type that only
// `syncSchema` creates (0018 adds 'queued' to `external_ingest_status`), and
// `syncSchema`, run next, applies the same change idempotently.
const ALREADY_EXISTS = new Set(["42P07", "42710", "42P06", "42701", "42723", "23505", "42704"])

function errorCode(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : undefined
}

/** Apply the committed drizzle migration SQL files (base tables) tolerantly.
 *  Also used by `scripts/dev-db.mts` to prepare a throwaway dev database. */
export async function applyMigrations(client: pg.Client): Promise<void> {
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort()
  for (const file of files) {
    const text = await readFile(`${MIGRATIONS_DIR}/${file}`, "utf8")
    for (const statement of text.split("--> statement-breakpoint")) {
      const trimmed = statement.trim()
      if (!trimmed) continue
      try {
        await client.query(trimmed)
      } catch (err) {
        if (!ALREADY_EXISTS.has(errorCode(err) ?? "")) throw err
      }
    }
  }
}

/**
 * vitest globalSetup: stand up a Postgres for the run and create the schema.
 * Prefers an externally supplied TEST_DATABASE_URL; otherwise spins up an
 * ephemeral local cluster when binaries are available. When neither is
 * possible, leaves TEST_DATABASE_URL unset so DB integration tests self-skip.
 * With REQUIRE_TEST_DB set (CI does) it throws instead: a run where every
 * database test skips looks green, and CI ran that way unseen for weeks.
 */
export default async function setup(): Promise<() => Promise<void>> {
  let cluster: EphemeralPg | null = null

  if (!process.env.TEST_DATABASE_URL) {
    if (!(await pgBinariesAvailable())) {
      if (process.env.REQUIRE_TEST_DB) {
        throw new Error(
          "[pg-harness] REQUIRE_TEST_DB is set, but there is no TEST_DATABASE_URL and no initdb/pg_ctl on PATH.",
        )
      }
      console.warn(
        "[pg-harness] No TEST_DATABASE_URL and no local Postgres binaries — DB integration tests will skip.",
      )
      return async () => {}
    }
    cluster = await startEphemeralPg()
    process.env.TEST_DATABASE_URL = cluster.url
  }

  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  try {
    await applyMigrations(client)
    // syncSchema is fully idempotent (IF NOT EXISTS guards) and adds the
    // increments the migration files don't (claimed_at, the claim index, …).
    await syncSchema(drizzle(client, { schema }))
  } finally {
    await client.end()
  }

  return async () => {
    if (cluster) await cluster.stop()
  }
}
