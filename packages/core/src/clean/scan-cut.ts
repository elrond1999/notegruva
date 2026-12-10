/**
 * Whether a page was cut off by the scanner, not by us: the scan frame was
 * smaller than the sheet, so ink runs right up to the frame's edge.
 *
 * Runs on the page exactly as it came in, before it is turned or cropped, so
 * the edge is the scanner's own: every page of a wrong-format scan is cut on
 * the same edge whichever way the sheet was fed. See docs/spec.md, *Scan check*.
 *
 * The scanner (a Lexmark CX923de) leaves a white band of 3 mm along every edge,
 * in Letter and in A3 alike, so music that is cut starts exactly where the band
 * ends. A whole page printed close to its edge has more white than that. The
 * band is a length, not a share of the frame, so the frame's real size has to be
 * known: the image alone does not tell A3 from A4. A note set's content can be
 * 299 mm tall and 212 mm wide, so A4 cuts too.
 */
import sharp from "sharp"

export type ScanEdge = "top" | "bottom" | "left" | "right"

export interface ScanCut {
  /** The edge of the scan frame the ink runs up to, before any turning. */
  edge: ScanEdge
  /** White between that edge and the first ink, as a share of the frame's
   *  size in that direction. */
  gap: number
}

/** Resolution of the check; high enough to keep a staff line, low enough to be fast. */
const ANALYSIS_WIDTH = 1275
/** Darker than this is ink. A scan is usually pure black and white. */
const INK_THRESHOLD = 128
/** White up to this wide is only the scanner's own band, so the sheet may go on
 *  past the frame. The band measures 3.0 mm; the next row of the check is 3.2. */
const MAX_GAP_MM = 3.1
/** A line needs this share of its pixels dark to count as ink, so dust does not. */
const MIN_INK = 0.006
/** A line this dark right at the frame is the scanner's own border or a spine.
 *  Further in it is a staff line the frame cut through, which is what we look for. */
const BORDER_INK = 0.6
const BORDER_ROWS = 1

/**
 * The closest edge the ink comes to, when it is close enough. `longSideMm` is the
 * frame's longer side. Pure, for tests.
 */
export function findScanCut(
  gray: Uint8Array,
  width: number,
  height: number,
  longSideMm: number,
): ScanCut | null {
  const limit = Math.floor((MAX_GAP_MM / longSideMm) * Math.max(width, height))
  const rows = new Int32Array(height)
  const columns = new Int32Array(width)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (gray[y * width + x] < INK_THRESHOLD) {
        rows[y]++
        columns[x]++
      }
    }
  }
  const gapFrom = (ink: Int32Array, lineLength: number, reverse: boolean): number | null => {
    for (let d = 0; d <= limit && d < ink.length; d++) {
      const count = ink[reverse ? ink.length - 1 - d : d]
      if (d <= BORDER_ROWS && count >= lineLength * BORDER_INK) return null
      if (count >= lineLength * MIN_INK) return d / ink.length
    }
    return null
  }
  const candidates: Array<{ edge: ScanEdge; gap: number | null }> = [
    { edge: "top", gap: gapFrom(rows, width, false) },
    { edge: "bottom", gap: gapFrom(rows, width, true) },
    { edge: "left", gap: gapFrom(columns, height, false) },
    { edge: "right", gap: gapFrom(columns, height, true) },
  ]
  return candidates.reduce<ScanCut | null>(
    (best, c) => (c.gap !== null && (best === null || c.gap < best.gap) ? { edge: c.edge, gap: c.gap } : best),
    null,
  )
}

/**
 * Check one page as it came in, on a frame whose longer side is `longSideMm`.
 * Null when the page looks whole.
 */
export async function detectScanCut(input: Buffer, longSideMm: number): Promise<ScanCut | null> {
  const { data, info } = await sharp(input)
    .flatten({ background: "#ffffff" })
    .grayscale()
    .resize({ width: ANALYSIS_WIDTH, withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return findScanCut(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height, longSideMm)
}
