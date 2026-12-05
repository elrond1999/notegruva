/**
 * How many pages of a batch show a wrong scan. Apart from lib/scan-cut.ts so the
 * home page and the files view can ask without loading the image and OCR code.
 */
import { db } from "@/db/index"
import { files, ingestBatchDocuments } from "@/db/schema"
import { confirmedBatchScanCutPages } from "@/lib/scan-cut-rules"
import { and, eq, inArray, isNotNull } from "drizzle-orm"

const scanCutColumns = {
  id: files.id,
  scanCut: files.scanCut,
  sourceId: files.sourceId,
  sourcePageNumber: files.sourcePageNumber,
}

/** The pages of a batch that show a wrong scan, wherever they have gone since.
 *  A page has been checked once it has an original; a page still waiting for a
 *  worker must not dilute the share. */
export async function countBatchScanCut(batchId: string): Promise<number> {
  const rows = await db
    .select(scanCutColumns)
    .from(files)
    .innerJoin(ingestBatchDocuments, eq(ingestBatchDocuments.id, files.batchDocumentId))
    .where(and(eq(ingestBatchDocuments.batchId, batchId), isNotNull(files.originalExpiresAt)))
  return confirmedBatchScanCutPages(rows)
}

/** The same for several batches at once, for the files view. */
export async function countBatchesScanCut(batchIds: string[]): Promise<Map<string, number>> {
  if (batchIds.length === 0) return new Map()
  const rows = await db
    .select({ ...scanCutColumns, batchId: ingestBatchDocuments.batchId })
    .from(files)
    .innerJoin(ingestBatchDocuments, eq(ingestBatchDocuments.id, files.batchDocumentId))
    .where(and(inArray(ingestBatchDocuments.batchId, batchIds), isNotNull(files.originalExpiresAt)))
  const byBatch = new Map<string, typeof rows>()
  for (const row of rows) byBatch.set(row.batchId, [...(byBatch.get(row.batchId) ?? []), row])
  return new Map(batchIds.map((id) => [id, confirmedBatchScanCutPages(byBatch.get(id) ?? [])]))
}
