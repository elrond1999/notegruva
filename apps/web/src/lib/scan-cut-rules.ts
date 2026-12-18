/**
 * The scan check's rules and wording, kept apart from lib/scan-cut.ts so client
 * components can use them without pulling in the database.
 */
import type { ScanCut, ScanEdge } from "@notegruva/core/clean"

/** Pages cut on the same edge before we call the scan itself wrong. One page
 *  proves little: a cover printed to its edge or a sheet fed askew does the same. */
export const SCAN_CUT_MIN_PAGES = 3
/** The share of the pages they must be. A long A3 session has a few sheets lying
 *  against the frame (4 of 289 on 2026-10-29); a wrong format cuts most of them
 *  (44 of 53, and 17 of 28 with 9 blank backs). */
export const SCAN_CUT_MIN_SHARE = 0.3

/** One file of a longer session is a wrong scan of its own at this many pages
 *  and this share. Stricter than the session's: a file can be a few sheets, and
 *  the answer is an email to everyone. On 2026-11-22 two files were cut on 33 of
 *  58 and 39 of 57 pages, in a session of 1034 where that was 13%. */
export const SCAN_CUT_FILE_MIN_PAGES = 10
export const SCAN_CUT_FILE_MIN_SHARE = 0.5

/** What to do about it, the same words everywhere it is said. */
export const SCAN_CUT_FIX = "Velg A3 som skanneformat på skriveren, og skann arkene på nytt."

/** On a single sheet: only a question, see `SCAN_CUT_MIN_PAGES`. */
export const SCAN_CUT_PAGE_HINT = "Noter eller tekst ligger så nær skannekanten at noe kan mangle. Sammenlign med originalen."

/** What a page stores. `sheet` is on the extra voices split off a page: the row
 *  of the sheet they were cut from, so they count as that one page. */
export type StoredScanCut = ScanCut & { sheet?: string }

export function isScanCut(value: unknown): value is StoredScanCut {
  if (typeof value !== "object" || value === null) return false
  const { edge, gap } = value as { edge?: unknown; gap?: unknown }
  return (edge === "top" || edge === "bottom" || edge === "left" || edge === "right") && typeof gap === "number"
}

export interface ScanCutRow {
  id: string
  scanCut?: unknown
  sourceId?: string | null
  sourcePageNumber?: number | null
}

/**
 * Whether these pages show a wrong scan: the edge most pages are cut on and how
 * many, or null when that is too few or too small a share. Give it every page
 * that was checked, not only the cut ones. The voices cut from one sheet are one
 * page, so a split page does not count three times.
 */
export function confirmedScanCut(rows: readonly ScanCutRow[]): { edge: ScanEdge; pages: number } | null {
  const pageOf = (row: ScanCutRow) => {
    if (isScanCut(row.scanCut) && row.scanCut.sheet) return row.scanCut.sheet
    return row.sourceId ? `${row.sourceId}:${row.sourcePageNumber}` : row.id
  }
  const byEdge = new Map<ScanEdge, Set<string>>()
  for (const row of rows) {
    if (!isScanCut(row.scanCut)) continue
    const pages = byEdge.get(row.scanCut.edge) ?? new Set<string>()
    pages.add(pageOf(row))
    byEdge.set(row.scanCut.edge, pages)
  }
  const [edge, pages] = [...byEdge].reduce<[ScanEdge | null, number]>(
    (best, [e, set]) => (set.size > best[1] ? [e, set.size] : best),
    [null, 0],
  )
  const total = new Set(rows.map(pageOf)).size
  return edge && pages >= SCAN_CUT_MIN_PAGES && pages >= total * SCAN_CUT_MIN_SHARE ? { edge, pages } : null
}

/**
 * How many pages of a batch show a wrong scan: the whole session's count, or
 * when the session is long enough to hide one, the pages of the files that are
 * cut on their own. The scanner's format can change between two files.
 */
export function confirmedBatchScanCutPages(rows: readonly ScanCutRow[]): number {
  const session = confirmedScanCutPages(rows)
  if (session > 0) return session
  const sourceIds = [...new Set(rows.flatMap((r) => r.sourceId ?? []))]
  return sourceIds.reduce((sum, sourceId) => {
    const file = rows.filter((r) => r.sourceId === sourceId)
    const cut = confirmedScanCut(file)
    const pages = new Set(file.map((r) => r.sourcePageNumber ?? r.id)).size
    const wrong =
      cut !== null && cut.pages >= SCAN_CUT_FILE_MIN_PAGES && cut.pages >= pages * SCAN_CUT_FILE_MIN_SHARE
    return sum + (wrong ? cut.pages : 0)
  }, 0)
}

/** How many pages `confirmedScanCut` counts, 0 when it finds no wrong scan. */
export function confirmedScanCutPages(rows: readonly ScanCutRow[]): number {
  return confirmedScanCut(rows)?.pages ?? 0
}
