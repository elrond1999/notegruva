/**
 * Looking for the same song again once analysis has named a set that came
 * from a batch (docs/spec.md, *Batch ingestion* → *After analysis*).
 *
 * Grouping only has the OCR title of each page; analysis reads the title far
 * better. So when a set's first Phase 2 run is done, its analyzed title and
 * arranger are matched against the org's other sets (`matchExistingSet`).
 * On the same title (and no other arranger), or a similar title with the
 * same arranger, the set goes to "Trenger tilsyn" (`similar`) with those
 * sets offered first in the picker.
 *
 * Sets are merged by a person ("Hører til…", "Slå sammen"), not here
 * (decided 2026-11-10): a note set is one arrangement, a title and an
 * arranger read by OCR can both be wrong, and a wrong merge is harder to undo
 * than a question is to answer.
 *
 * The one exception is printer scans over SFTP, where nobody is watching:
 * sets of the same SFTP batch with the same title (and no other arranger)
 * are one song grouping split, so they are merged into the one with the
 * most pages. A near title, or a set from another batch, still asks, and
 * nothing is merged while the Styreportalen sync holds one of the sets.
 *
 * Two editions of one song that Notegruva split (lib/edition-split.ts) are never
 * a match for each other, and a third set with that title matches only the
 * edition it is of.
 *
 * Runs once per title (`duplicate_checked_at`, cleared by `run-analyze.ts`
 * when a re-analysis names another piece), so "Behold som nytt notesett"
 * sticks through later re-analyses that keep the title. Never throws.
 */
import { db } from "@/db/index"
import { files, ingestBatches, noteSets } from "@/db/schema"
import { and, count, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm"
import { matchExistingSet } from "@notegruva/core/pipeline"
import { hasNumberedParts } from "@/lib/edition-links"
import { areEditions, songTitle } from "@/lib/editions"
import { mergeNoteSetInto } from "@/lib/note-set-merge"
import { parseOutcome } from "@/lib/ingest-grouping"
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets"
import { isSyncLocked } from "@/lib/sync-lock"
import { logger } from "@/lib/log"

const log = logger("pipeline")

export type DuplicateCheck = "merged" | "review" | "none"

interface MergeCandidate {
  id: string
  pipelineStatus: string
  createdAt: Date
  pages: number
}

/** The set the others merge into: one still being analyzed (it cannot be
 *  moved), else the most pages, then the oldest. */
export function pickMergeTarget<T extends MergeCandidate>(sets: T[]): T {
  const busy = sets.find((s) => s.pipelineStatus !== "done" && s.pipelineStatus !== "failed")
  if (busy) return busy
  return [...sets].sort(
    (a, b) => b.pages - a.pages || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  )[0]
}

export async function checkForDuplicateSet(noteSetId: string, orgId: string): Promise<DuplicateCheck> {
  try {
    // Claim the check: once per title, only for an analyzed set from a batch
    // that is not already waiting for a decision.
    const [set] = await db
      .update(noteSets)
      .set({ duplicateCheckedAt: new Date() })
      .where(
        and(
          eq(noteSets.id, noteSetId),
          eq(noteSets.orgId, orgId),
          eq(noteSets.pipelineStatus, "done"),
          isNull(noteSets.duplicateCheckedAt),
          isNotNull(noteSets.ingestBatchId),
          isNull(noteSets.reviewReason),
        ),
      )
      .returning({
        id: noteSets.id,
        title: noteSets.title,
        arranger: noteSets.arranger,
        composer: noteSets.composer,
        ingestBatchId: noteSets.ingestBatchId,
        externalIngestStatus: noteSets.externalIngestStatus,
        createdAt: noteSets.createdAt,
        editionOfNoteSetId: noteSets.editionOfNoteSetId,
      })
    if (!set?.title) return "none"

    // Staging sets still being ingested, or holding unsorted pages, hold
    // pages of many songs and are not note sets.
    const inFlight = stagingSetsNotYetNoteSets(orgId)
    const candidates = await db
      .select({
        id: noteSets.id,
        title: noteSets.title,
        arranger: noteSets.arranger,
        composer: noteSets.composer,
        ingestBatchId: noteSets.ingestBatchId,
        pipelineStatus: noteSets.pipelineStatus,
        externalIngestStatus: noteSets.externalIngestStatus,
        createdAt: noteSets.createdAt,
        editionOfNoteSetId: noteSets.editionOfNoteSetId,
        numbered: hasNumberedParts,
      })
      .from(noteSets)
      .where(
        and(
          eq(noteSets.orgId, orgId),
          ne(noteSets.id, noteSetId),
          isNotNull(noteSets.title),
          notInArray(noteSets.id, inFlight),
        ),
      )

    const others = candidates.filter((o) => !areEditions(set, o))

    const match = matchExistingSet(
      { title: songTitle(set), arrangers: set.arranger ?? [], composers: set.composer ?? [], numbered: await isFlexSet(noteSetId) },
      others.map((o) => ({
        id: o.id,
        title: songTitle(o),
        arrangers: o.arranger ?? [],
        composers: o.composer ?? [],
        editionOf: o.editionOfNoteSetId,
        numbered: o.numbered,
      })),
      { compareVersions: true },
    )
    if (match.kind === "none") return "none"
    const ids = match.kind === "match" ? [match.id] : match.ids

    // Printer scans only: the same title in the same SFTP batch is one song
    // grouping split (`matchExistingSet` already dropped other arrangers).
    // Anything else waits for a person, however sure the match.
    const sameTitle = match.kind !== "similar" || match.sameTitle
    const batch =
      sameTitle && set.ingestBatchId
        ? await db.query.ingestBatches.findFirst({
            where: eq(ingestBatches.id, set.ingestBatchId),
            columns: { channel: true },
          })
        : undefined
    const sameBatch =
      batch?.channel === "sftp"
        ? others.filter((o) => ids.includes(o.id) && o.ingestBatchId === set.ingestBatchId)
        : []
    // A set the Styreportalen sync holds is left alone (lib/sync-lock.ts):
    // then the split waits for a person like any other match.
    const held = [set, ...sameBatch].some((o) => isSyncLocked(o.externalIngestStatus))
    if (sameBatch.length > 0 && !held) {
      const pages = await countPages([noteSetId, ...sameBatch.map((o) => o.id)])
      const group = [{ ...set, pipelineStatus: "done" }, ...sameBatch].map((o) => ({
        ...o,
        pages: pages.get(o.id) ?? 0,
      }))
      const target = pickMergeTarget(group)
      for (const source of group) {
        if (source.id === target.id) continue
        if (source.pipelineStatus !== "done" && source.pipelineStatus !== "failed") continue
        await mergeNoteSetInto(orgId, source.id, target.id)
      }
      log.info("merged a set split by grouping", {
        orgId,
        noteSetId,
        targetId: target.id,
        merged: group.length - 1,
      })
      // The title also matched sets from elsewhere: the merged set asks about
      // those, since its own check may already be spent.
      const elsewhere = ids.filter((id) => !sameBatch.some((o) => o.id === id))
      if (elsewhere.length > 0) {
        await db
          .update(noteSets)
          .set({ reviewReason: "similar", reviewCandidates: elsewhere, updatedAt: new Date() })
          .where(and(eq(noteSets.id, target.id), eq(noteSets.orgId, orgId)))
        await markOutcomeReview(target.id)
      }
      return "merged"
    }

    await db
      .update(noteSets)
      .set({ reviewReason: "similar", reviewCandidates: ids, updatedAt: new Date() })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
    await markOutcomeReview(noteSetId)
    return "review"
  } catch (error) {
    log.error("duplicate check failed", error, { orgId, noteSetId })
    return "none"
  }
}

/** Whether a voice of the set has a part number ("Part 1 in Bb"). */
async function isFlexSet(noteSetId: string): Promise<boolean> {
  const [page] = await db
    .select({ id: files.id })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), isNull(files.duplicateOfId), sql`${files.assignedInstrument} ? 'part'`))
    .limit(1)
  return page !== undefined
}

/** Pages per note set, ignored ones left out. */
export async function countPages(noteSetIds: string[]): Promise<Map<string, number>> {
  if (noteSetIds.length === 0) return new Map()
  const rows = await db
    .select({ noteSetId: files.noteSetId, pages: count(files.id) })
    .from(files)
    .where(and(inArray(files.noteSetId, noteSetIds), isNull(files.ignoredAt)))
    .groupBy(files.noteSetId)
  return new Map(rows.map((r) => [r.noteSetId, r.pages]))
}

/** The batch email lists the set under "trenger tilsyn". */
async function markOutcomeReview(noteSetId: string): Promise<void> {
  const batches = await db
    .select({ id: ingestBatches.id, outcome: ingestBatches.outcome })
    .from(ingestBatches)
    .where(sql`${ingestBatches.outcome} @> ${JSON.stringify([{ noteSetId }])}::jsonb`)
  for (const batch of batches) {
    const outcome = parseOutcome(batch.outcome).map((o) =>
      o.noteSetId === noteSetId ? { ...o, kind: "review" as const } : o,
    )
    await db.update(ingestBatches).set({ outcome }).where(eq(ingestBatches.id, batch.id))
  }
}
