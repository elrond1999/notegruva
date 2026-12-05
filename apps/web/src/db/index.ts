import pg from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import * as schema from "./schema"
import { logger } from "@/lib/log"

const log = logger("db")

// Plain node-postgres over TCP, so any Postgres works: the hosted database in
// production (through its PgBouncer pooler), the throwaway `pnpm dev:db`
// cluster, and the test database. A pool reuses a small, bounded set of
// sockets; the old per-query HTTP driver exhausted ephemeral ports under batch
// load (`read EADDRNOTAVAIL`).
function makeDb() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set")
  }
  // Bound connections per machine so the fleet's total stays under the
  // pooler's limit. Total ≈ (MAX_FLEET workers + web machines) × DB_POOL_MAX.
  // DATABASE_URL must point at the pooler (PgBouncer); instrumentation.ts
  // warns at startup if it doesn't.
  const max = Number(process.env.DB_POOL_MAX) || 10
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max })
  // An idle socket the server or pooler closes emits here. Without a listener
  // node-postgres rethrows it and the process dies; the pool drops the client
  // and opens a new one on the next query.
  pool.on("error", (err) => {
    log.warn("idle database connection closed", { message: err.message })
  })
  return drizzle(pool, { schema })
}

type Db = ReturnType<typeof makeDb>

let cached: Db | null = null

// An injected instance lives on `globalThis`, not only in this module: the
// bundler instantiates this module once for the instrumentation hook and
// once for the routes, so a module-level variable set at boot is invisible
// to the routes (the same split docs/spec.md records for the telemetry sink).
const OVERRIDE_KEY = Symbol.for("@notegruva/web#dbOverride")
type GlobalWithOverride = { [OVERRIDE_KEY]?: Db }

function getDb(): Db {
  const override = (globalThis as GlobalWithOverride)[OVERRIDE_KEY]
  if (override) return override
  if (!cached) cached = makeDb()
  return cached
}

/**
 * Test seam: inject a drizzle instance (e.g. a node-postgres connection to an
 * ephemeral Postgres) so integration tests exercise the real query layer
 * against a real database. The `db` proxy resolves through `getDb()` on every
 * access, so this takes effect immediately. Production code never calls this.
 */
export function __setDbForTests(instance: Db): void {
  ;(globalThis as GlobalWithOverride)[OVERRIDE_KEY] = instance
  cached = instance
}

// Lazy proxy so `import { db }` doesn't open a connection at module load —
// `next build` evaluates route modules to collect page data, and that runs
// without DATABASE_URL in the environment.
export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    const real = getDb()
    const value = Reflect.get(real, prop, real)
    return typeof value === "function" ? value.bind(real) : value
  },
})

/** Rows from `db.execute`: node-postgres returns a `QueryResult` (`{ rows }`),
 *  other drivers a bare array. */
export function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  if (result && typeof result === "object" && "rows" in result) {
    return (result as { rows: T[] }).rows
  }
  return []
}
