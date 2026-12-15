import { createHash } from "node:crypto"
import { db } from "@/db/index"
import { files as filesTable } from "@/db/schema"
import type { AssignedInstrument, PageEntry } from "@/app/_components/types"
import { getStorage } from "@/lib/storage"
import type { StorageMode } from "@/lib/storage"
import { and, asc, eq, isNull } from "drizzle-orm"
import type { IngestFile, SyncPages } from "./types"
import { choosePages, planNotefils } from "./styreportalen/notefil-plan"

export interface IngestFileRow {
  id: string
  originalName: string
  pageCategory: "cover" | "score" | "instrument"
  assignedInstrument: AssignedInstrument | null
  sortOrder: number
  approved: boolean
  /** `files.clean_analysis`: what the order of a voice's pages is read from. */
  analysis: PageEntry["analysis"] | null
}

/**
 * The pages a sync sends: cleaned, not a duplicate, not ignored, and not an
 * overview page (the instrument list stays in Notegruva; the score goes up,
 * see `docs/specs/third-party-ingest-styreportalen.md#cover-and-overview-handling`).
 * Shared by the sync and the voice check before it, so both see the same voices.
 * Rows come in scan order. Each carries its stored analysis, because the plan
 * sorts a voice's pages the way the set's page does (`planNotefils`).
 */
export async function selectIngestFileRows(noteSetId: string): Promise<IngestFileRow[]> {
  const rows = await db
    .select({
      id: filesTable.id,
      originalName: filesTable.originalName,
      pageCategory: filesTable.pageCategory,
      assignedInstrument: filesTable.assignedInstrument,
      cleanedBlobUrl: filesTable.cleanedBlobUrl,
      sortOrder: filesTable.sortOrder,
      pageApprovedAt: filesTable.pageApprovedAt,
      cleanAnalysis: filesTable.cleanAnalysis,
    })
    .from(filesTable)
    .where(
      and(
        eq(filesTable.noteSetId, noteSetId),
        isNull(filesTable.duplicateOfId),
        isNull(filesTable.ignoredAt),
      ),
    )
    .orderBy(asc(filesTable.sortOrder), asc(filesTable.createdAt))

  return rows.flatMap((row) =>
    (row.pageCategory === "cover" || row.pageCategory === "score" || row.pageCategory === "instrument") &&
    row.cleanedBlobUrl
      ? [
          {
            id: row.id,
            originalName: row.originalName,
            pageCategory: row.pageCategory,
            assignedInstrument: (row.assignedInstrument as AssignedInstrument | null) ?? null,
            sortOrder: row.sortOrder,
            approved: row.pageApprovedAt !== null,
            // The same reading of the column as the set's page (note-set-detail.tsx).
            analysis: (row.cleanAnalysis as PageEntry["analysis"] | null) ?? null,
          },
        ]
      : [],
  )
}

/**
 * Whether a sync of `pages` would send any part at all. With `approved`, a
 * set where no voice (nor the score) has an approved page sends nothing,
 * so the queue turns it down rather than let it fail in the portal. Reads no
 * image bytes: a part's pages, not their content, decide it.
 */
export async function hasPartToSend(noteSetId: string, pages: SyncPages): Promise<boolean> {
  const rows = await selectIngestFileRows(noteSetId)
  const plans = planNotefils(
    rows.map((r) => ({
      fileId: r.id,
      pageCategory: r.pageCategory,
      assignedInstrument: r.assignedInstrument,
      sortOrder: r.sortOrder,
      contentHash: "",
      approved: r.approved,
    })),
  )
  return choosePages(plans, pages).send.length > 0
}

/**
 * The pages a sync sends, with their cleaned PNG bytes and a hash of each.
 * The hashes are what tells the sync which parts changed since the last one
 * (`notefil-plan.ts`), so the check before a sync reads them too.
 */
export async function loadIngestFiles(
  noteSetId: string,
  storageMode: StorageMode,
): Promise<IngestFile[]> {
  const storage = getStorage(storageMode)
  const rows = await selectIngestFileRows(noteSetId)
  return Promise.all(
    rows.map(async (row) => {
      const buffer = await storage.read(row.id, "cleaned")
      return {
        fileId: row.id,
        fileName: row.originalName,
        contentType: "image/png",
        contentBuffer: buffer,
        pageCategory: row.pageCategory,
        assignedInstrument: row.assignedInstrument,
        sortOrder: row.sortOrder,
        contentHash: createHash("sha256").update(buffer).digest("hex"),
        approved: row.approved,
        analysis: row.analysis,
      }
    }),
  )
}
