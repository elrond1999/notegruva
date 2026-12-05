/**
 * Whether a page was cut off by the scanner, not by us: the scan frame was
 * smaller than the sheet, so ink runs right up to the frame's edge.
 *
 * Runs on the page exactly as it came in, before it is turned or cropped, so
 * the edge is the scanner's own: every page of a wrong-format scan is cut on
 * the same edge whichever way the sheet was fed. See docs/spec.md, *Scan check*.
 *
 * Measured 2026-11-05 on 33 stored scans from one Lexmark CX923de. In Letter,
 * ink starts about 3 mm from the frame's bottom edge, the first ink past a white
 * band the scanner leaves. In A3 no page has ink that close: the nearest is
 * about 8 mm, on a frame 419 mm tall. A note set's content can be 299 mm tall
 * and 212 mm wide, so A4 cuts too.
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
/** Ink this close to the edge means the sheet may go on past the frame: about
 *  4 mm on Letter, 6 mm on A3. */
const MAX_GAP = 0.014
/** A line needs this share of its pixels dark to count as ink, so dust does not. */
const MIN_INK = 0.006
/** A line this dark right at the frame is the scanner's own border or a spine.
 *  Further in it is a staff line the frame cut through, which is what we look for. */
const BORDER_INK = 0.6
const BORDER_ROWS = 1

/** The closest edge the ink comes to, when it is close enough. Pure, for tests. */
export function findScanCut(gray: Uint8Array, width: number, height: number): ScanCut | null {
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
    const limit = Math.ceil(ink.length * MAX_GAP)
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

/** Check one page as it came in. Null when the page looks whole. */
export async function detectScanCut(input: Buffer): Promise<ScanCut | null> {
  const { data, info } = await sharp(input)
    .flatten({ background: "#ffffff" })
    .grayscale()
    .resize({ width: ANALYSIS_WIDTH, withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return findScanCut(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height)
}
