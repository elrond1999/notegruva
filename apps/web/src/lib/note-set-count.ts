/**
 * The numbers behind the fact next to the brand in the top bar
 * (app/_components/header-stats.tsx). First: how many of the org's note sets
 * are published in the external archive (Styreportalen).
 *
 * It is the same number as the home page's *Publisert* group: a set counts
 * only while its status is `synced` (lib/note-set-status.ts) and it does not
 * wait under *Trenger tilsyn*. So a set that is uploading again, or that got
 * new pages after its upload, does not count until it is published again.
 * The status comes from `noteSetStatus()` itself, so the two places cannot
 * disagree.
 */
import { latestApprovalSql, unreviewedPagesSql } from "@/lib/note-set-review-sql"
import { db } from "@/db/index"
import { files, ingestBatches, noteSets } from "@/db/schema"
import { and, count, eq, gt, isNull, ne, or, sql } from "drizzle-orm"
import { noteSetStatus, parseVoiceSummary, toDate } from "@/lib/note-set-status"
import type { HeaderStats } from "@/app/_components/header-stats-model"

/**
 * How many pages the org has scanned, for the top bar's rotating fact. Every
 * file row is one scanned page (a PDF is split into one row per page), and
 * all of them count: copies, ignored pages and pages still unsorted were
 * scanned too.
 */
export async function countScannedPages(orgId: string): Promise<number> {
  const [row] = await db
    .select({ pages: count(files.id) })
    .from(files)
    .innerJoin(noteSets, eq(files.noteSetId, noteSets.id))
    .where(eq(noteSets.orgId, orgId))
  return row?.pages ?? 0
}

/** The two numbers behind the top bar's facts (header-stats-model.ts). */
export async function readHeaderStats(orgId: string): Promise<HeaderStats> {
  const [published, pages] = await Promise.all([countSyncedNoteSets(orgId), countScannedPages(orgId)])
  return { published, pages }
}

export async function countSyncedNoteSets(orgId: string): Promise<number> {
  // Only a finished sync on a processed set can be `synced`, so the database
  // narrows the rows before the status is derived.
  const [rows, inFlight] = await Promise.all([
    db
      .select({
        id: noteSets.id,
        pipelineStatus: noteSets.pipelineStatus,
        voiceSummary: noteSets.voiceSummary,
        pagesAddedAt: noteSets.pagesAddedAt,
        uploadingUntil: noteSets.uploadingUntil,
        externalIngestStatus: noteSets.externalIngestStatus,
        externalIngestedAt: noteSets.externalIngestedAt,
        fileCount: count(files.id),
        latestPageAt: sql<Date | string | null>`max(${files.createdAt})`,
        unreviewedPages: unreviewedPagesSql,
        latestApprovalAt: latestApprovalSql,
      })
      .from(noteSets)
      .leftJoin(files, and(eq(files.noteSetId, noteSets.id), isNull(files.ignoredAt)))
      .where(
        and(
          eq(noteSets.orgId, orgId),
          eq(noteSets.externalIngestStatus, "done"),
          eq(noteSets.pipelineStatus, "done"),
          isNull(noteSets.reviewReason),
        ),
      )
      .groupBy(noteSets.id),
    // Staging sets that are not note sets (lib/staging-sets.ts), with the
    // batch status: an open batch's set is still collecting pages.
    db
      .select({ stagingNoteSetId: ingestBatches.stagingNoteSetId, status: ingestBatches.status })
      .from(ingestBatches)
      .where(
        and(
          eq(ingestBatches.orgId, orgId),
          or(ne(ingestBatches.status, "grouped"), gt(ingestBatches.unsortedPages, 0)),
        ),
      ),
  ])
  const batchStatusOf = new Map(inFlight.map((b) => [b.stagingNoteSetId, b.status]))
  const now = Date.now()
  return rows.filter((s) => {
    const batchStatus = batchStatusOf.get(s.id)
    if (batchStatus === "grouped") return false
    const status = noteSetStatus({
      pipelineStatus: s.pipelineStatus,
      fileCount: s.fileCount,
      collecting: batchStatus === "open" || (s.uploadingUntil != null && s.uploadingUntil.getTime() > now),
      voiceSummary: parseVoiceSummary(s.voiceSummary),
      unreviewedPages: s.unreviewedPages,
      latestApprovalAt: toDate(s.latestApprovalAt),
      pagesAddedAt: s.pagesAddedAt,
      latestPageAt: toDate(s.latestPageAt),
      externalIngestStatus: s.externalIngestStatus,
      externalIngestedAt: s.externalIngestedAt,
    })
    return status === "synced"
  }).length
}
