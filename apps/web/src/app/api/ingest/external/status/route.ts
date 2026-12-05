/**
 * GET /api/ingest/external/status?ids=a,b — where each set's upload to the
 * portal stands, for the pages that follow a queued sync (the set's page, the
 * home page's bulk upload), and the stored check before it (`check`:
 * running, waiting for an answer, or how it ended). The check and the sync
 * run on the server whether or not anyone asks.
 *
 * Asking also kicks the sync queue (lib/external/sync-queue.ts): a sync whose
 * machine died is taken up again once someone looks at it.
 */
import { and, eq, inArray } from "drizzle-orm"
import type { IngestError } from "@/app/_components/external-sync"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { getOrgId } from "@/lib/auth"
import { kickSyncQueue } from "@/lib/external/sync-queue"
import { readSyncCheck } from "@/app/_components/sync-check-model"

export async function GET(request: Request): Promise<Response> {
  const ids = (new URL(request.url).searchParams.get("ids") ?? "")
    .split(",")
    .filter(Boolean)
    .slice(0, 200)
  if (ids.length === 0) return Response.json({ sets: [] })

  const orgId = await getOrgId()
  const rows = await db
    .select({
      id: noteSets.id,
      status: noteSets.externalIngestStatus,
      progress: noteSets.externalIngestProgress,
      error: noteSets.externalIngestError,
      warnings: noteSets.externalIngestWarnings,
      check: noteSets.externalSyncCheck,
      externalId: noteSets.externalId,
      externalUrl: noteSets.externalUrl,
      externalIngestedAt: noteSets.externalIngestedAt,
    })
    .from(noteSets)
    .where(and(inArray(noteSets.id, ids), eq(noteSets.orgId, orgId)))

  if (rows.some((r) => r.status === "queued" || r.status === "running")) kickSyncQueue()

  const now = Date.now()
  return Response.json({
    sets: rows.map((r) => {
      // Only the code and text: the debug fields (step, bundleId) are for `scripts/sync-debug.mts`.
      const error = r.error as IngestError | null
      return {
        id: r.id,
        status: r.status,
        progress: r.status === "running" ? r.progress : null,
        error:
          r.status === "failed" && error
            ? {
                code: error.code,
                message: error.message,
                sessionExpired: error.code === "SESSION_EXPIRED",
                stoppedAt: error.stoppedAt,
              }
            : null,
        warnings: r.warnings ?? [],
        // The check before the upload, while the set is not in the queue yet.
        check: r.status === "queued" || r.status === "running" ? null : readSyncCheck(r.check, now),
        externalId: r.externalId,
        externalUrl: r.externalUrl,
        externalIngestedAt: r.externalIngestedAt?.toISOString() ?? null,
      }
    }),
  })
}
