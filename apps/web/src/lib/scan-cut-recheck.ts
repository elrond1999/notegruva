/**
 * Judge the stored **Avskåret?** marks again with today's scan check
 * (docs/spec.md, *Scan check*), for when the check itself has changed. Only
 * takes marks away: a page without one is `scripts/backfill-scan-cut.mts`' job.
 *
 * Each marked page is read from its source PDF, the way a worker gets it. A mark
 * on an extra voice (`sheet`) follows the page it was cut from. A page that can
 * not be read keeps its mark.
 */
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { extractPageImage, openPdfDocument } from "@/lib/pdf-split"
import { isScanCut } from "@/lib/scan-cut-rules"
import { getStorage } from "@/lib/storage"
import { detectScanCut } from "@notegruva/core/clean"
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm"

export interface ScanCutRecheck {
  /** Marked pages read again. The extra voices cut from a page are not counted. */
  checked: number
  /** Pages whose mark the check no longer makes. */
  falseIds: string[]
  /** Pages that could not be read, with the reason. */
  failed: Array<{ id: string; reason: string }>
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Read every marked page again. Writes nothing. */
export async function recheckScanCuts(onSource?: (done: number, of: number) => void): Promise<ScanCutRecheck> {
  const marked = await db
    .select({
      id: files.id,
      scanCut: files.scanCut,
      sourceId: files.sourceId,
      pageNumber: files.sourcePageNumber,
      storageMode: noteSets.storageMode,
    })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(and(isNotNull(files.scanCut), isNotNull(files.sourceId), isNotNull(files.sourcePageNumber)))

  const bySource = new Map<string, typeof marked>()
  for (const row of marked) {
    if (!row.sourceId || !isScanCut(row.scanCut) || row.scanCut.sheet) continue
    bySource.set(row.sourceId, [...(bySource.get(row.sourceId) ?? []), row])
  }

  const result: ScanCutRecheck = { checked: 0, falseIds: [], failed: [] }
  let done = 0
  for (const [sourceId, rows] of bySource) {
    try {
      const pdf = await openPdfDocument(await getStorage(rows[0].storageMode).read(sourceId, "source"))
      try {
        for (const row of rows) {
          try {
            const { image, longSideMm } = await extractPageImage(pdf, row.pageNumber ?? 0)
            const cut = await detectScanCut(image, longSideMm)
            result.checked++
            if (!cut) result.falseIds.push(row.id)
          } catch (error) {
            result.failed.push({ id: row.id, reason: reasonOf(error) })
          }
        }
      } finally {
        await pdf.destroy()
      }
    } catch (error) {
      result.failed.push(...rows.map((row) => ({ id: row.id, reason: reasonOf(error) })))
    }
    onSource?.(++done, bySource.size)
  }
  return result
}

/** Remove the marks of these pages and of the voices cut from them. Returns how
 *  many rows lost one. */
export async function clearScanCuts(ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0
  const cleared = await db
    .update(files)
    .set({ scanCut: null })
    .where(
      and(isNotNull(files.scanCut), or(inArray(files.id, [...ids]), inArray(sql`${files.scanCut}->>'sheet'`, [...ids]))),
    )
    .returning({ id: files.id })
  return cleared.length
}
