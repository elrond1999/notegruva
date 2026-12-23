/**
 * Moving every page of one note set into another: the "Hører til…" decision
 * in "Trenger tilsyn" (docs/spec.md, *Batch ingestion* → *Review*).
 *
 * Files and their file stage runs re-point (blobs are keyed by file id, so
 * nothing is copied), the emptied set and its own analysis are deleted, the
 * target is stamped with new pages (`stampPagesAdded`: back to
 * `file_processing` when it was finished) and its ready-check re-armed, which
 * re-runs its Phase 2 over every page, so the cover, the overview and the
 * voices are picked again with the pages that came in. A batch waiting on the
 * source for its notification waits on the target instead, and an email
 * delivery that linked the source links the target. A source that sat in
 * "Trenger tilsyn" gives its count back to the org's usage, and a target
 * that was asking about the source stops asking. Two editions of one song that
 * are merged stay one set: the analysis never splits it again.
 */
import { db } from "@/db/index"
import { emailDeliveries, files, ingestBatches, noteSets, stageRuns } from "@/db/schema"
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm"
import { areEditions } from "@/lib/editions"
import { kickReadyCheck } from "@/lib/ingest-kick"
import { stampPagesAdded } from "@/lib/note-set-ready"
import { parseOutcome, type OutcomeEntry } from "@/lib/ingest-grouping"
import { refundNoteSetCreated } from "@/lib/org-usage"

export async function mergeNoteSetInto(
  orgId: string,
  sourceId: string,
  targetId: string,
): Promise<void> {
  if (sourceId === targetId) return
  const [source, target] = await Promise.all(
    [sourceId, targetId].map((id) =>
      db.query.noteSets.findFirst({
        where: and(eq(noteSets.id, id), eq(noteSets.orgId, orgId)),
        columns: {
          id: true,
          pipelineStatus: true,
          reviewReason: true,
          reviewCandidates: true,
          ingestBatchId: true,
          editionOfNoteSetId: true,
        },
      }),
    ),
  )
  if (!source || !target) throw new Error("Fant ikke notesettet")
  // A set still being analyzed would have its run torn out from under it.
  if (source.pipelineStatus !== "done" && source.pipelineStatus !== "failed") {
    throw new Error("Vent til notesettet er ferdig behandlet")
  }

  const moved = await db
    .update(files)
    .set({ noteSetId: targetId, updatedAt: new Date() })
    .where(eq(files.noteSetId, sourceId))
    .returning({ id: files.id })
  const movedIds = moved.map((m) => m.id)
  if (movedIds.length > 0) {
    await db.update(stageRuns).set({ noteSetId: targetId }).where(inArray(stageRuns.fileId, movedIds))
  }
  await db.delete(stageRuns).where(and(eq(stageRuns.noteSetId, sourceId), isNull(stageRuns.fileId)))
  // The other editions of the source's song belong with the target now.
  await db
    .update(noteSets)
    .set({ editionOfNoteSetId: targetId })
    .where(and(eq(noteSets.editionOfNoteSetId, sourceId), ne(noteSets.id, targetId)))
  if (areEditions(source, target)) {
    await db.update(noteSets).set({ splitSuggestionDismissedAt: new Date() }).where(eq(noteSets.id, targetId))
  }
  await db.delete(noteSets).where(and(eq(noteSets.id, sourceId), eq(noteSets.orgId, orgId)))
  // A batch set that was waiting for this decision was never a note set of
  // its own: grouping only made it to ask, so it is not counted as used.
  if (source.reviewReason && source.ingestBatchId) await refundNoteSetCreated(orgId)
  // The target may itself be asking whether it belongs with the source.
  const stored: unknown = target.reviewCandidates
  const candidates = Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []
  if (candidates.includes(sourceId)) {
    const left = candidates.filter((id) => id !== sourceId)
    await db
      .update(noteSets)
      .set(left.length > 0 ? { reviewCandidates: left } : { reviewReason: null, reviewCandidates: null })
      .where(and(eq(noteSets.id, targetId), eq(noteSets.orgId, orgId)))
  }
  await stampPagesAdded(targetId)
  await db
    .update(emailDeliveries)
    .set({ noteSetId: targetId })
    .where(eq(emailDeliveries.noteSetId, sourceId))

  const waiting = await db
    .select({ id: ingestBatches.id, outcome: ingestBatches.outcome })
    .from(ingestBatches)
    .where(sql`${ingestBatches.outcome} @> ${JSON.stringify([{ noteSetId: sourceId }])}::jsonb`)
  for (const batch of waiting) {
    const outcome = parseOutcome(batch.outcome)
    const next: OutcomeEntry[] = outcome.some((o) => o.noteSetId === targetId)
      ? outcome.filter((o) => o.noteSetId !== sourceId)
      : outcome.map((o) => (o.noteSetId === sourceId ? { noteSetId: targetId, kind: "added" } : o))
    await db.update(ingestBatches).set({ outcome: next }).where(eq(ingestBatches.id, batch.id))
  }

  kickReadyCheck(targetId, orgId)
}
