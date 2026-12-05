import { db } from "@/db/index"
import { checkDatabase } from "@/lib/db-health"
import { logger } from "@/lib/log"

const log = logger("db")

export const dynamic = "force-dynamic"

/**
 * Readiness probe for the database: `select 1` through the app's own pool.
 * Called once by the deploy workflow after each deploy, so a deploy that
 * cannot reach the database fails its run. Not Fly's health check (that is
 * `/api/health`, which stays DB-free). Public like `/api/health`; it answers
 * only ok or not, and the reason goes to the server log.
 */
export async function GET(): Promise<Response> {
  const result = await checkDatabase(db)
  if (!result.ok) log.error("database health check failed", { error: result.error, ms: result.ms })
  return Response.json(
    { ok: result.ok, ms: result.ms },
    { status: result.ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  )
}
