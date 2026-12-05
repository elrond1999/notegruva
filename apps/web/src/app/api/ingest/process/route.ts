import { kickProcessing } from "@/lib/ingest-kick"
import { requireEditableNoteSetOrResponse } from "@/lib/note-set-access"

/**
 * Recovery re-kick. Processing is normally driven server-side from the upload
 * route (`/api/ingest` → `kickProcessing`), so the happy path never touches
 * this endpoint. It exists as a thin fallback the client can poke when it
 * returns to an unfinished set whose drain may have died (all workers gone, or
 * a tab reopened mid-upload): it just re-runs `kickProcessing`, which fans out
 * (prod) or starts a background drain (dev) for any files still queued or stuck
 * in `processing` (the claim's stale sweep reclaims the latter). Idempotent and
 * cheap — returns immediately; per-file progress reaches the UI via DB polling.
 */
export async function POST(request: Request) {
  const { noteSetId } = (await request.json().catch(() => ({}))) as { noteSetId?: string }

  if (!noteSetId) {
    return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  }

  const orgId = await requireEditableNoteSetOrResponse(noteSetId)
  if (orgId instanceof Response) return orgId

  const result = await kickProcessing(noteSetId, orgId)
  return Response.json(result)
}
