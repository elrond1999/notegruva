/**
 * Pure shaping of the atomic-claim query result. Kept dependency-free (no `@/`
 * imports) so the pull queue's row mapping can be unit-tested without a live
 * database. Used by lib/ingest-queue.ts's claimNextFile.
 */

export interface ClaimedFile {
  id: string
  originalName: string
  sortOrder: number
  cleanedBlobUrl: string | null
  cleanAnalysis: unknown
  /** Source-PDF fan-out: render this page of the shared source doc. */
  sourceId: string | null
  sourcePageNumber: number | null
  /** A re-run by hand: read the page again from its raw scan
   *  (lib/rerun-pages.ts). Any other value on the row reads as none. */
  rerunMode: "raw" | null
  /** This claim took the page over from a worker that died or stalled. */
  takenOver: boolean
  /** Take-overs of this page so far, this one included. */
  staleClaims: number
  imageEdited?: boolean
}

interface ClaimRow {
  id: string
  original_name: string
  sort_order: number
  cleaned_blob_url: string | null
  clean_analysis: unknown
  source_id: string | null
  source_page_number: number | null
  rerun_mode?: string | null
  image_edited_at?: unknown
  stale_claims?: number
  taken_over?: boolean
}

/**
 * Extract the (zero or one) claimed row from whatever `db.execute` returns. The
 * node-postgres driver yields a `QueryResult` (`{ rows }`); other
 * shapes return a bare array. Returns null when the queue is dry (no row
 * updated, so nothing claimable).
 */
export function firstClaimRow(result: unknown): ClaimedFile | null {
  const rows: unknown = Array.isArray(result)
    ? result
    : result && typeof result === "object" && "rows" in result
      ? (result as { rows: unknown }).rows
      : undefined
  if (!Array.isArray(rows) || rows.length === 0) return null
  const row = rows[0] as ClaimRow
  return {
    id: row.id,
    originalName: row.original_name,
    sortOrder: row.sort_order,
    cleanedBlobUrl: row.cleaned_blob_url,
    cleanAnalysis: row.clean_analysis,
    sourceId: row.source_id,
    sourcePageNumber: row.source_page_number,
    rerunMode: row.rerun_mode === "raw" ? "raw" : null,
    takenOver: row.taken_over === true,
    ...(row.image_edited_at != null ? { imageEdited: true } : {}),
    staleClaims: row.stale_claims ?? 0,
  }
}

/** Only the original whole page can be replaced by a fresh PDF render.
 * Ingest renames the first slice too, even though it retains the source id. */
export function wholePdfPage(file: ClaimedFile) {
  const { sourceId, sourcePageNumber: page } = file
  if (file.rerunMode !== "raw" || file.imageEdited || !sourceId || !page ||
      !file.originalName.endsWith(` (side ${page})`)) return null
  return { sourceId, page }
}
