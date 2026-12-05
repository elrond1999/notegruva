import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { UPLOAD_GATE_TTL_MS } from "@/lib/note-set-ready"
import { kickReadyCheck, warmFleet } from "@/lib/ingest-kick"
import { requireEditableNoteSetOrResponse } from "@/lib/note-set-access"
import { closeBatch, findOpenBatchForStaging } from "@/lib/ingest-batch"
import { and, eq, sql } from "drizzle-orm"

/**
 * Upload-in-flight gate. The client posts `{ uploading: true }` (heartbeating
 * while a batch is uploading) and `{ uploading: false }` when the batch is
 * fully landed. While the gate is set, the note-set pipeline defers so it can't
 * fire on a partial set mid-batch (see note-set-ready.ts). This is the client
 * declaring upload *scope* — it does not drive the drain (that's server-side);
 * it only tells the server not to finalize until the batch is in.
 *
 * `true` stamps `uploading_until = now() + TTL` (auto-expires if the client
 * goes away). `false` clears it and pokes the ready-check so Phase 2 can run
 * the moment uploads settle.
 */
export async function POST(request: Request) {
  const { noteSetId, uploading } = (await request.json().catch(() => ({}))) as {
    noteSetId?: string
    uploading?: boolean
  }

  if (!noteSetId) {
    return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  }

  const orgId = await requireEditableNoteSetOrResponse(noteSetId)
  if (orgId instanceof Response) return orgId

  if (uploading) {
    await db
      .update(noteSets)
      .set({
        uploadingUntil: sql`now() + (${UPLOAD_GATE_TTL_MS} || ' milliseconds')::interval`,
      })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
    // Boot the worker fleet now, while bytes are still uploading, so the real
    // claim burst (once pages land) hits warm machines. Each heartbeat re-warms,
    // keeping the fleet awake through a long upload. Fire-and-forget.
    warmFleet()
    return Response.json({ gated: true })
  }

  // A home-page drop: every file has landed, so the batch is complete and
  // can be sorted into note sets (closing lifts the gate and re-arms the
  // ready-check itself).
  const batch = await findOpenBatchForStaging(noteSetId)
  if (batch?.channel === "upload") {
    await closeBatch(batch.id, orgId)
    return Response.json({ gated: false })
  }

  await db
    .update(noteSets)
    .set({ uploadingUntil: null })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
  // Uploads settled — run the ready-check now (the per-file drains may have
  // already completed and deferred while gated, so nothing else would). On a
  // worker: Phase 2 never runs on the web machine.
  kickReadyCheck(noteSetId, orgId)
  return Response.json({ gated: false })
}
