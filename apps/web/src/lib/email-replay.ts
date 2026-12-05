/**
 * Replaying a held delivery once its sender is approved.
 *
 * This is what makes approval worth doing: the mail that was refused becomes a
 * real note set without anyone resending it. The replay deliberately goes
 * through the same `email` batch as a live delivery (`lib/ingest-batch.ts`),
 * so a replayed message and a directly-accepted one produce identical results.
 *
 * The delivery row is updated to `accepted` rather than kept as a rejection: it
 * *was* ultimately accepted, and leaving it red with a note-set link beside it
 * would read as a contradiction in the log. The reason field records who
 * approved it, so the history isn't lost.
 */
import { db } from "@/db/index"
import { emailDeliveries } from "@/db/schema"
import { and, eq, isNotNull, sql } from "drizzle-orm"
import { titleFromSubject } from "@/lib/email-subject"
import { addBatchFile, closeBatch, openBatch } from "@/lib/ingest-batch"
import { kickProcessing } from "@/lib/ingest-kick"
import { parseHeldFiles, readHeldFile, releaseHold } from "@/lib/email-hold"

export interface ReplayOutcome {
  /** Staging note sets created, one per replayed delivery (each is then
   *  sorted into songs like a live delivery). */
  noteSetIds: string[]
  /** Deliveries whose blobs could not be read back (expired or purged). */
  failed: number
}

/**
 * Replay every still-held delivery from `address` in `orgId`. Called right
 * after the address is approved.
 */
export async function replayHeldDeliveries(
  orgId: string,
  address: string,
  approvedBy: string | null,
): Promise<ReplayOutcome> {
  const rows = await db
    .select({
      id: emailDeliveries.id,
      subject: emailDeliveries.subject,
      heldFiles: emailDeliveries.heldFiles,
    })
    .from(emailDeliveries)
    .where(
      and(
        eq(emailDeliveries.orgId, orgId),
        eq(emailDeliveries.fromAddress, address.toLowerCase()),
        isNotNull(emailDeliveries.heldUntil),
        sql`${emailDeliveries.heldUntil} > now()`,
      ),
    )

  const noteSetIds: string[] = []
  let failed = 0

  for (const row of rows) {
    const held = parseHeldFiles(row.heldFiles)
    if (held.length === 0) continue

    try {
      const hint = titleFromSubject(row.subject)
      const batch = await openBatch(orgId, "email", { title: hint, titleHint: hint })
      const noteSetId = batch.stagingNoteSetId

      // Sequential, like the live path: intake derives sort_order from the max
      // already in the set, so concurrency would collide on it.
      for (const file of held) {
        await addBatchFile(batch, {
          name: file.name,
          mimeType: file.mimeType,
          buffer: await readHeldFile(file),
        })
      }

      await kickProcessing(noteSetId, orgId)
      await closeBatch(batch.id, orgId)

      await db
        .update(emailDeliveries)
        .set({
          status: "accepted",
          noteSetId,
          reason: approvedBy
            ? `Avsender godkjent av ${approvedBy}; e-posten ble kjørt på nytt.`
            : "Avsender godkjent; e-posten ble kjørt på nytt.",
        })
        .where(eq(emailDeliveries.id, row.id))

      await releaseHold(row.id, held)
      noteSetIds.push(noteSetId)
    } catch (error) {
      // One unreadable hold must not block the others — the sender is approved
      // either way, and the row keeps its reason so the failure is visible.
      const message = error instanceof Error ? error.message : "Unknown error"
      console.error(`[email] replay failed for delivery ${row.id}: ${message}`)
      failed++
    }
  }

  return { noteSetIds, failed }
}
