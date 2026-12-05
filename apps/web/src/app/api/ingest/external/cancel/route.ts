/**
 * POST /api/ingest/external/cancel — stop uploads to the portal: take queued
 * sets out of the sync queue and stop a running one (lib/external/
 * sync-queue.ts). The set goes back to `idle`; a run on any machine notices
 * at its next heartbeat and closes its browser. Parts it already uploaded
 * stay in the portal and in the set's record, so the next upload skips them.
 *
 * Body: `{ noteSetIds: string[] }` or `{ noteSetId }`.
 */
import { getOrgId } from "@/lib/auth"
import { cancelSyncs } from "@/lib/external/sync-queue"

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as {
    noteSetId?: unknown
    noteSetIds?: unknown
  }
  const ids = (Array.isArray(body.noteSetIds) ? body.noteSetIds : [body.noteSetId])
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .slice(0, 200)
  if (ids.length === 0) {
    return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  }
  await cancelSyncs(await getOrgId(), ids)
  return Response.json({ ok: true })
}
