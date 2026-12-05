/**
 * What the server is doing for an org right now, for the header's activity
 * pill (app/_components/activity-pill.tsx, rules in activity-model.ts):
 * batches still arriving or being sorted, note sets being read, and the
 * Styreportalen queue. Three small queries; the pill polls it.
 * See docs/spec.md, *The activity pill*.
 */
import { db } from "@/db/index"
import { files, ingestBatchDocuments, ingestBatches, noteSets } from "@/db/schema"
import { and, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm"
import { MOVED_CHANNEL } from "@/lib/batch-labels"
import { bulkQueueItems } from "@/lib/external/bulk-sync"
import { listSyncQueue } from "@/lib/external/sync-queue"
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets"
import type { Activity, IntakeItem, ProcessingItem } from "@/app/_components/activity-model"

export async function loadActivity(orgId: string): Promise<Activity> {
  const [intake, processing, sync, bulk] = await Promise.all([
    loadIntake(orgId),
    loadProcessing(orgId),
    listSyncQueue(orgId),
    bulkQueueItems(orgId),
  ])
  // A bulk upload that is still checked or waits for an answer is one row
  // before its sets (lib/external/bulk-sync.ts).
  return { intake, processing, sync: [...bulk, ...sync] }
}

/** Batches that are open (files still arrive) or closed (waiting to be sorted). */
async function loadIntake(orgId: string): Promise<IntakeItem[]> {
  const batches = await db
    .select({
      id: ingestBatches.id,
      channel: ingestBatches.channel,
      status: ingestBatches.status,
    })
    .from(ingestBatches)
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        ne(ingestBatches.channel, MOVED_CHANNEL),
        inArray(ingestBatches.status, ["open", "closed"]),
      ),
    )
  if (batches.length === 0) return []
  const ids = batches.map((b) => b.id)
  const [docCounts, pageCounts] = await Promise.all([
    db
      .select({ batchId: ingestBatchDocuments.batchId, files: sql<number>`count(*)::int` })
      .from(ingestBatchDocuments)
      .where(inArray(ingestBatchDocuments.batchId, ids))
      .groupBy(ingestBatchDocuments.batchId),
    db
      .select({
        batchId: ingestBatchDocuments.batchId,
        pages: sql<number>`count(${files.id})::int`,
        processed: sql<number>`count(${files.id}) filter (where ${files.status} in ('done', 'failed'))::int`,
      })
      .from(files)
      .innerJoin(ingestBatchDocuments, eq(files.batchDocumentId, ingestBatchDocuments.id))
      .where(inArray(ingestBatchDocuments.batchId, ids))
      .groupBy(ingestBatchDocuments.batchId),
  ])
  const docsOf = new Map(docCounts.map((d) => [d.batchId, d.files]))
  const pagesOf = new Map(pageCounts.map((p) => [p.batchId, p]))
  return batches.map((b) => ({
    id: b.id,
    channel: b.channel,
    state: b.status === "open" ? "receiving" : "sorting",
    files: docsOf.get(b.id) ?? 0,
    pages: pagesOf.get(b.id)?.pages ?? 0,
    processed: pagesOf.get(b.id)?.processed ?? 0,
  }))
}

/**
 * Sets the pipeline is reading: what the home page calls *Behandles*
 * (`noteSetStatus`). A set with no pages, one the browser still uploads into,
 * one that is uploading to Styreportalen, and a staging set that is no note
 * set (lib/staging-sets.ts) are left out. The first three are not being read.
 * A staging set is the batch while it arrives or is sorted (it shows in
 * `loadIntake`), and afterwards the holder of the pages grouping could not
 * place: it keeps `file_processing` for good, since it is never analyzed.
 */
async function loadProcessing(orgId: string): Promise<ProcessingItem[]> {
  return db
    .select({ id: noteSets.id, title: noteSets.title, pipelineStatus: noteSets.pipelineStatus })
    .from(noteSets)
    .where(
      and(
        eq(noteSets.orgId, orgId),
        notInArray(noteSets.pipelineStatus, ["done", "failed"]),
        notInArray(noteSets.externalIngestStatus, ["queued", "running"]),
        or(isNull(noteSets.uploadingUntil), sql`${noteSets.uploadingUntil} <= now()`),
        notInArray(noteSets.id, stagingSetsNotYetNoteSets(orgId)),
        // Plain SQL: in a single-table select drizzle leaves `${noteSets.id}`
        // unqualified, and inside the subquery it would bind to files.id.
        sql`exists (select 1 from files f where f.note_set_id = note_sets.id and f.ignored_at is null)`,
      ),
    )
    .orderBy(noteSets.updatedAt)
}
