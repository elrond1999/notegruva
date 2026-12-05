import { sql } from "drizzle-orm"
import type { SQL } from "drizzle-orm"

/** How long the probe waits for the database before calling it down. */
export const DB_HEALTH_TIMEOUT_MS = 5000

export interface DbHealth {
  ok: boolean
  /** Round trip of `select 1`, or the time until the timeout or error. */
  ms: number
  /** Why it failed, for the server log only. Never sent to the caller. */
  error?: string
}

interface Executor {
  execute(query: SQL): Promise<unknown>
}

/**
 * Run `select 1` against the app's database. Used by `/api/health/db`, which
 * the deploy workflow calls once after each deploy. Not used by Fly's health
 * check: that runs every few seconds on every machine, and a database blip
 * would mark healthy machines failing (docs/spec.md, *Deploys and shutdown*).
 */
export async function checkDatabase(db: Executor, timeoutMs = DB_HEALTH_TIMEOUT_MS): Promise<DbHealth> {
  const start = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs)
  })
  try {
    await Promise.race([db.execute(sql`select 1`), timeout])
    return { ok: true, ms: Date.now() - start }
  } catch (err) {
    return { ok: false, ms: Date.now() - start, error: err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}
