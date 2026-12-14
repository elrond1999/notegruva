/**
 * Ingest batches as the files view shows them: each batch
 * with its uploaded documents, where each document's pages went, and the
 * note sets the batch produced. Read-only; see docs/spec.md, *Batch
 * ingestion* → *The files view*.
 */
import { latestApprovalSql, unreviewedPagesSql } from "@/lib/note-set-review-sql"
import { db } from "@/db/index"
import { files, ingestBatchDocuments, ingestBatches, noteSets } from "@/db/schema"
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm"
import { MOVED_CHANNEL } from "@/lib/batch-labels"
import { parseOutcome, type OutcomeEntry } from "@/lib/ingest-grouping"
import { newMarker, type NewMarker } from "@/lib/new-marker"
import { countBatchesScanCut } from "@/lib/scan-cut-counts"
import {
  noteSetStatus,
  noteSetStatusDetail,
  noteSetStatusWarning,
  parseVoiceSummary,
  toDate,
  type NoteSetStatus,
  type NoteSetStatusInput,
} from "@/lib/note-set-status"

/** What a batch is doing, in the order a batch moves through them. */
export type BatchState = "receiving" | "sorting" | "processing" | "ready" | "empty"

export interface BatchSetSummary {
  id: string
  title: string | null
  kind: OutcomeEntry["kind"]
  reviewReason: string | null
  reviewCandidates: string[]
  pipelineStatus: string
  /** Where the set stands in the workflow (lib/note-set-status.ts). */
  status: NoteSetStatus
  statusDetail: string | null
  /** "5 ukategorisert", shown beside the status (`noteSetStatusWarning`). */
  statusWarning: string | null
  newMarker: NewMarker
  pagesAddedAfterSync: boolean
}

export interface BatchDocumentSummary {
  id: string
  name: string
  size: number
  receivedAt: Date
  pages: { total: number; done: number; failed: number; active: number }
  /** The note sets the document's pages ended up in, once sorted. */
  destinations: Array<{ id: string; title: string | null; pages: number }>
  /** Pages sorting could not place: still in the batch's staging set,
   *  waiting under Filer (docs/spec.md, *Unsorted pages*). */
  unsorted: number
}

export interface BatchSummary {
  id: string
  channel: string
  status: "open" | "closed" | "grouped"
  state: BatchState
  createdAt: Date
  notifiedAt: Date | null
  stagingNoteSetId: string
  /** Pages left unsorted by grouping, across the batch's documents. */
  unsortedPages: number
  /** Pages showing that the scan was cut off by the scanner (lib/scan-cut.ts). */
  scanCutPages: number
  documents: BatchDocumentSummary[]
  sets: BatchSetSummary[]
}

const TERMINAL = new Set(["done", "failed"])

function candidateIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []
}

export async function loadBatchSummaries(orgId: string, limit: number): Promise<BatchSummary[]> {
  const batches = await db
    .select()
    .from(ingestBatches)
    // A "moved" batch is pages a person moved out of a set, not something
    // that came in; it shows only in the staging area.
    .where(and(eq(ingestBatches.orgId, orgId), ne(ingestBatches.channel, MOVED_CHANNEL)))
    .orderBy(desc(ingestBatches.createdAt))
    .limit(limit)
  if (batches.length === 0) return []

  const batchIds = batches.map((b) => b.id)
  const scanCut = await countBatchesScanCut(batchIds)
  const documents = await db
    .select()
    .from(ingestBatchDocuments)
    .where(inArray(ingestBatchDocuments.batchId, batchIds))
    .orderBy(asc(ingestBatchDocuments.sortStart))
  const documentIds = documents.map((d) => d.id)
  const pages =
    documentIds.length > 0
      ? await db
          .select({
            id: files.id,
            batchDocumentId: files.batchDocumentId,
            noteSetId: files.noteSetId,
            status: files.status,
          })
          .from(files)
          .where(inArray(files.batchDocumentId, documentIds))
      : []

  const outcomeIds = batches.flatMap((b) => parseOutcome(b.outcome).map((o) => o.noteSetId))
  const setIds = [...new Set([...outcomeIds, ...pages.map((p) => p.noteSetId)])]
  const sets =
    setIds.length > 0
      ? await db
          .select({
            id: noteSets.id,
            title: noteSets.title,
            reviewReason: noteSets.reviewReason,
            reviewCandidates: noteSets.reviewCandidates,
            pipelineStatus: noteSets.pipelineStatus,
            ingestBatchId: noteSets.ingestBatchId,
            pagesAddedAt: noteSets.pagesAddedAt,
            lastOpenedAt: noteSets.lastOpenedAt,
            externalIngestedAt: noteSets.externalIngestedAt,
            externalIngestStatus: noteSets.externalIngestStatus,
            uploadingUntil: noteSets.uploadingUntil,
            voiceSummary: noteSets.voiceSummary,
          })
          .from(noteSets)
          .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, setIds)))
      : []
  const setById = new Map(sets.map((s) => [s.id, s]))
  // Every page of each set (not only this batch's), for the status: how many
  // there are and when the newest arrived.
  const pageStats =
    sets.length > 0
      ? await db
          .select({
            noteSetId: files.noteSetId,
            count: sql<number>`count(*)::int`,
            latestAt: sql<Date | string | null>`max(${files.createdAt})`,
            unreviewedPages: unreviewedPagesSql,
            latestApprovalAt: latestApprovalSql,
          })
          .from(files)
          .where(
            and(
              inArray(
                files.noteSetId,
                sets.map((s) => s.id),
              ),
              isNull(files.ignoredAt),
            ),
          )
          .groupBy(files.noteSetId)
      : []
  const statsById = new Map(pageStats.map((p) => [p.noteSetId, p]))
  const now = Date.now()
  const statusOf = (set: (typeof sets)[number]) => {
    const stats = statsById.get(set.id)
    const input: NoteSetStatusInput = {
      pipelineStatus: set.pipelineStatus,
      fileCount: stats?.count ?? 0,
      collecting: set.uploadingUntil != null && set.uploadingUntil.getTime() > now,
      voiceSummary: parseVoiceSummary(set.voiceSummary),
      unreviewedPages: stats?.unreviewedPages ?? 0,
      latestApprovalAt: toDate(stats?.latestApprovalAt ?? null),
      pagesAddedAt: set.pagesAddedAt,
      latestPageAt: toDate(stats?.latestAt ?? null),
      externalIngestStatus: set.externalIngestStatus,
      externalIngestedAt: set.externalIngestedAt,
    }
    const status = noteSetStatus(input)
    return {
      status,
      statusDetail: noteSetStatusDetail(input, status),
      statusWarning: noteSetStatusWarning(input, status),
    }
  }

  return batches.map((batch) => {
    const status: BatchSummary["status"] = batch.status
    // A grouped batch's staging set that still holds pages is not a
    // destination: those pages are the batch's unsorted ones.
    const holder = status === "grouped" && batch.unsortedPages > 0 ? batch.stagingNoteSetId : null
    const docs = documents
      .filter((d) => d.batchId === batch.id)
      .map((d): BatchDocumentSummary => {
        const own = pages.filter((p) => p.batchDocumentId === d.id)
        const perSet = new Map<string, number>()
        let unsorted = 0
        for (const page of own) {
          if (page.noteSetId === holder) unsorted++
          else perSet.set(page.noteSetId, (perSet.get(page.noteSetId) ?? 0) + 1)
        }
        return {
          id: d.id,
          name: d.name,
          size: d.size,
          receivedAt: d.receivedAt,
          pages: {
            total: own.length,
            done: own.filter((p) => p.status === "done").length,
            failed: own.filter((p) => p.status === "failed").length,
            active: own.filter((p) => !TERMINAL.has(p.status)).length,
          },
          // While the batch is open or closed the pages still sit in the
          // staging set, which is the batch itself, not a destination.
          destinations:
            status === "grouped"
              ? [...perSet.entries()].map(([id, count]) => ({
                  id,
                  title: setById.get(id)?.title ?? null,
                  pages: count,
                }))
              : [],
          unsorted,
        }
      })

    const outcome = parseOutcome(batch.outcome)
    const outcomeSets = outcome.flatMap((o): BatchSetSummary[] => {
      const set = setById.get(o.noteSetId)
      if (!set) return []
      return [
        {
          id: set.id,
          title: set.title,
          kind: o.kind,
          reviewReason: set.reviewReason,
          reviewCandidates: candidateIds(set.reviewCandidates),
          pipelineStatus: set.pipelineStatus,
          ...statusOf(set),
          newMarker: newMarker(set),
          pagesAddedAfterSync:
            set.pagesAddedAt !== null &&
            set.externalIngestedAt !== null &&
            set.pagesAddedAt > set.externalIngestedAt,
        },
      ]
    })

    const anyActivePage = docs.some((d) => d.pages.active > 0)
    const anyActiveSet = outcomeSets.some((s) => !TERMINAL.has(s.pipelineStatus))
    const state: BatchState =
      status === "open"
        ? "receiving"
        : status === "closed"
          ? "sorting"
          : docs.length === 0 && outcomeSets.length === 0
            ? "empty"
            : anyActivePage || anyActiveSet
              ? "processing"
              : "ready"

    return {
      id: batch.id,
      channel: batch.channel,
      status,
      state,
      createdAt: batch.createdAt,
      notifiedAt: batch.notifiedAt,
      stagingNoteSetId: batch.stagingNoteSetId,
      unsortedPages: status === "grouped" ? batch.unsortedPages : 0,
      scanCutPages: scanCut.get(batch.id) ?? 0,
      documents: docs,
      sets: outcomeSets,
    }
  })
}
