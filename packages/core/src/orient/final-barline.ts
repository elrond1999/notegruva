/**
 * Detect whether an image ends with a "final barline" — the thin–thick double
 * bar publishers print at the end of a piece. Presence on a voice's last page
 * is a strong structural signal that the part is complete; absence across all
 * pages of a voice means the ending is missing.
 *
 * Approach (band-free, longest-run based):
 *  1. Resize to a fixed analysis width so thickness measurements are
 *     comparable across scans.
 *  2. For each column from the last staff down (the bottom portion of the
 *     page, or higher when the music stops early), compute the longest
 *     contiguous vertical ink run.
 *  3. Columns whose longest run exceeds a staff-height threshold are
 *     "barline columns". Note stems, dynamics letters, and copyright text
 *     fall below this threshold.
 *  4. Group contiguous barline columns into runs — each run is one barline.
 *     A thin barline is 1–2 columns wide; a final barline is several columns.
 *  5. The rightmost run is the candidate final barline. Compare its width to
 *     the median width of the other runs; a meaningfully thicker rightmost
 *     run = final barline.
 *
 * The detector is robust to "thin double bars" (e.g. before a time-signature
 * change) because both columns of that pair are thin — neither stands out.
 */

import sharp from "sharp"
import { findStaffSystems } from "./staff-count.js"

const ANALYSIS_WIDTH = 1600

const INK_THRESHOLD = 200

/**
 * Scan only the bottom fraction of the page — that's where the last staff
 * sits. Going higher pulls in middle-of-page barlines that we don't care
 * about.
 */
const BOTTOM_REGION_FRACTION = 0.35

/**
 * Head-room above the last staff's detected top, as a fraction of page
 * height, so a barline that pokes above the top staff line stays whole.
 */
const LAST_STAFF_PAD_FRACTION = 0.01

/**
 * Minimum vertical ink-run length (in resampled pixels) for a column to be
 * considered a "barline candidate". A staff at AW=1600 is roughly 30–40 px
 * tall; note stems and tall letters fall well below this.
 */
const MIN_BARLINE_RUN_PX = 22

/**
 * Once we have the thickest-run width and the median width of *other* runs,
 * flag as final barline when the ratio is at least this large. Tuned against
 * Loch Lomond pages: real final barlines hit 4–8×; multi-measure-rest end
 * caps stop around 3×.
 */
const THICKNESS_RATIO_THRESHOLD = 3.5

/** Floor on absolute thickness — guards against declaring a 2-px run "thick" because every other run is 1-px. */
const MIN_FINAL_BAR_WIDTH_PX = 4

/**
 * We pick the thickest run that lives at or past this x-fraction of the page.
 * Anything to the left of this (system-grouping brackets, mid-page rest caps,
 * bold typography, section dividers before a time-signature change) is
 * disqualified — a final barline always sits at the right end of the music.
 */
const RIGHT_PORTION_X_FRACTION = 0.6

export interface FinalBarlineResult {
  hasFinalBarline: boolean
  /** Width in resampled pixels of the thickest barline-candidate run. */
  thickestBarWidth: number
  /** Median width across the other barline-candidate runs in the bottom region. */
  medianOtherBarWidth: number
  /** thickestBarWidth / max(medianOtherBarWidth, 1). */
  thicknessRatio: number
  /** Number of barline-candidate runs found in the bottom region. */
  barCount: number
  /** x-center of the thickest run as a fraction of analysis-width (0..1). */
  thickestXFraction: number
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

export async function detectFinalBarline(buf: Buffer): Promise<FinalBarlineResult> {
  const empty: FinalBarlineResult = {
    hasFinalBarline: false,
    thickestBarWidth: 0,
    medianOtherBarWidth: 0,
    thicknessRatio: 0,
    barCount: 0,
    thickestXFraction: 0,
  }

  const meta = await sharp(buf).metadata()
  const origW = meta.width ?? 0
  const origH = meta.height ?? 0
  if (origW === 0 || origH === 0) return empty

  const scale = Math.min(1, ANALYSIS_WIDTH / origW)
  const w = Math.round(origW * scale)
  const h = Math.round(origH * scale)

  const grayBuf = await sharp(buf).resize(w, h).grayscale().raw().toBuffer()
  const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

  // A sparse part (timpani: two staves of rests) can end a third of the way
  // down, above the bottom region. Start at the last staff in that case, so
  // its final barline is seen. Pages whose music reaches the bottom region
  // scan exactly as before.
  const staves = findStaffSystems(gray, w, h)
  const lastStaff = staves[staves.length - 1]
  const yStart = Math.max(
    0,
    Math.round(
      Math.min(
        h * (1 - BOTTOM_REGION_FRACTION),
        lastStaff ? lastStaff.top - h * LAST_STAFF_PAD_FRACTION : Infinity,
      ),
    ),
  )

  // longestRun[x] = longest contiguous run of ink pixels in column x within
  // the bottom region. Computed column-major.
  const longestRun = new Uint16Array(w)
  for (let x = 0; x < w; x++) {
    let best = 0
    let cur = 0
    for (let y = yStart; y < h; y++) {
      if (gray[y * w + x] < INK_THRESHOLD) {
        cur++
        if (cur > best) best = cur
      } else {
        cur = 0
      }
    }
    longestRun[x] = best
  }

  // Contiguous runs of "barline candidate" columns.
  const runs: Array<{ left: number; right: number; width: number }> = []
  let runStart = -1
  for (let x = 0; x < w; x++) {
    const isBarCol = longestRun[x] >= MIN_BARLINE_RUN_PX
    if (isBarCol && runStart < 0) {
      runStart = x
    } else if (!isBarCol && runStart >= 0) {
      runs.push({ left: runStart, right: x, width: x - runStart })
      runStart = -1
    }
  }
  if (runStart >= 0) {
    runs.push({ left: runStart, right: w, width: w - runStart })
  }

  if (runs.length === 0) return empty

  // Constraint: the candidate must live in the right portion of the page —
  // the rightmost barline is the only one that can be a "final" barline.
  // This excludes system-grouping brackets on the far left (which are often
  // thicker than the final bar itself) and any mid-page bold typography.
  const xCutoff = w * RIGHT_PORTION_X_FRACTION
  let thickestIdx = -1
  for (let i = 0; i < runs.length; i++) {
    const center = (runs[i].left + runs[i].right) / 2
    if (center < xCutoff) continue
    if (thickestIdx < 0 || runs[i].width > runs[thickestIdx].width) thickestIdx = i
  }
  if (thickestIdx < 0) return { ...empty, barCount: runs.length }

  const thickest = runs[thickestIdx]
  // Median taken across *all* other runs — brackets and mid-page features
  // contribute to the "typical bar width" baseline along with regular barlines.
  const others = runs.filter((_, i) => i !== thickestIdx).map((r) => r.width)
  const med = others.length > 0 ? median(others) : 0
  const ratio = med > 0 ? thickest.width / med : thickest.width
  const xFraction = (thickest.left + thickest.right) / 2 / w

  const hasFinalBarline =
    thickest.width >= MIN_FINAL_BAR_WIDTH_PX &&
    ratio >= THICKNESS_RATIO_THRESHOLD

  return {
    hasFinalBarline,
    thickestBarWidth: thickest.width,
    medianOtherBarWidth: med,
    thicknessRatio: ratio,
    barCount: runs.length,
    thickestXFraction: xFraction,
  }
}
