/**
 * Bleed detection: identify and exclude fragments from adjacent pages.
 *
 * When scanning sheet music, parts of a neighboring page sometimes appear
 * at the edges. This module detects those fragments by looking for a
 * gap pattern: [ink] → [empty gap] → [main content], then adjusts the
 * crop box inward past the gap.
 *
 * Since the orient stage has already corrected rotation, bleed boundaries
 * are straight vertical/horizontal lines — a simple column/row scan
 * from each edge is sufficient.
 */

import type { CropBox, BleedResult } from "./types.js"

/** Pixel value below which a pixel is considered "ink". */
export const INK_THRESHOLD = 200

/** Minimum dark pixels in a row/column to count as significant. */
export const MIN_INK_PIXELS = 5

/**
 * Minimum consecutive empty cols/rows to confirm a bleed gap,
 * as a fraction of the scanned dimension.
 */
const MIN_GAP_FRACTION = 0.03
const MIN_GAP_FLOOR = 8

/** Bleed fragment must be smaller than this fraction of the dimension. */
const MAX_BLEED_FRACTION = 0.15

/**
 * Maximum number of internal gaps (small white runs absorbed back into the
 * "ink" zone) the bleed candidate may have.
 *
 * Real adjacent-page bleed shows up as one continuous strip of fragmented
 * text — the candidate accumulates 0 internal gaps before hitting the
 * main inter-page white margin. A publisher voice header (instrument
 * label + bold title + subtitle + credits) has multiple distinct text
 * lines separated by small white rows; small enough to be absorbed by
 * MIN_GAP_FRACTION but visible as separate ink runs. Without this
 * limit a multi-line publisher header at the top of a stacked-voice
 * page reads exactly like the [bleed][gap][content] pattern and gets
 * trimmed away along with the title.
 */
const MAX_INTERNAL_GAPS_FOR_BLEED = 1

/**
 * Maximum peak ink density (fraction of scan-line width with dark pixels)
 * allowed inside a bleed candidate. Real adjacent-page bleed shows up as
 * scattered text fragments / partial staff line ends — even at its densest
 * row, the ink count rarely exceeds 3% of the scan-line width. A
 * publisher header band — instrument label ("Drums", "Flutes") or bold
 * title — has at least one row lighting up 5%+ of the width even after
 * 800-wide downsampling shrinks the glyphs. When small inter-band gaps
 * fall below MIN_GAP_FRACTION and get absorbed back into the candidate's
 * ink zone via internalGaps, the internal-gap cap alone misses cases
 * where only one absorbed gap separates a corner annotation from the
 * rest of a multi-line header. The peak-density floor catches those: any
 * row inside the candidate that carries real header text disqualifies
 * the whole candidate as bleed.
 */
const MAX_BLEED_PEAK_INK_FRACTION = 0.04

/**
 * Gap size (as a fraction of the scanned dimension) above which we trust
 * the candidate as bleed even if it fails the peak-ink density check.
 *
 * Edge contamination from an adjacent sheet routinely shows the pattern
 * "stacked text + music fragments crammed into a narrow strip with a
 * clear page-margin gap before the real content starts" — and the
 * stacked elements push the per-column ink past
 * MAX_BLEED_PEAK_INK_FRACTION, making it misclassify as content.
 *
 * Paired with MIN_BLEED_SIZE_TO_GAP_RATIO to avoid the inverse mistake:
 * single-line publisher headers ("3rd Trombone - 2") at the top edge
 * also have a wide blank gap before the music staves, but the
 * candidate's size is tiny relative to that gap. Real bleed is multi-
 * line so its size approaches (or exceeds) its trailing gap.
 */
const STRONG_BLEED_GAP_FRACTION = 0.06

/**
 * Minimum candidate-size-to-gap ratio for the wide-gap override to fire.
 *
 * A real adjacent-page bleed strip is multi-line: copyright banner +
 * credit + music fragment stacked vertically, giving the candidate a
 * size comparable to (often larger than) the page-margin gap that
 * follows it — ratios above ~0.5 are typical. A single-line publisher
 * header at the top of a part page produces a tiny candidate (one
 * line of text, ~10 rows) above a much larger pre-staff gap, ratio
 * well below 0.3. Falling back to the peak-ink check in that range
 * preserves the header.
 */
const MIN_BLEED_SIZE_TO_GAP_RATIO = 0.3

/**
 * A strip at the top that starts this many rows or more below the scan's edge
 * has white paper above it, so it is the page's own header, not a neighbour.
 *
 * A sheet that lies above this one runs off the edge of the scan, and so does
 * what shows of it. A part name has the page's top margin above it. The ink
 * checks alone cannot tell the two apart: a short name is as light as a
 * fragment ("Flute" has 16 dark pixels in its densest row, "Horn in F" 25 to
 * 32, against a limit of 32). Measured on 550 source pages of 83 uploads,
 * all with a deep top crop (2026-12-23): 37 lost a strip at the top, 29 of
 * them a header and 8 a stray mark. None lost a neighbouring sheet.
 *
 * Keeping a stray line costs nothing. Losing the name leaves the page with no
 * voice.
 */
const MIN_HEADER_MARGIN = 4

/** Fewer rows than this is a speck or a scanner line, not a line of print. The
 *  smallest part name measured is 5 rows high. */
export const MIN_HEADER_HEIGHT = 4

/** Only scan the outer portion of each edge. */
const SCAN_LIMIT_FRACTION = 0.30

/** Padding added between the detected content edge and the crop boundary. */
const PADDING = 25

/**
 * Detect bleed fragments at each edge and return an adjusted crop box
 * that excludes them.
 *
 * Scans from each image edge toward the center looking for the pattern:
 * [optional margin] → [bleed ink] → [gap ≥ MIN_GAP] → [main content ink].
 * If found and the bleed zone is < MAX_BLEED_FRACTION of the dimension,
 * the crop is adjusted to exclude the bleed. At the top, a strip with white
 * paper above it is the page's header and stays.
 */
export function detectBleed(
  gray: Uint8Array,
  width: number,
  height: number,
  initialCrop: CropBox,
): BleedResult {
  const bleedDetected = { left: false, right: false, top: false, bottom: false }

  let newLeft = initialCrop.left
  let newTop = initialCrop.top
  let newRight = initialCrop.left + initialCrop.width
  let newBottom = initialCrop.top + initialCrop.height

  const hGap = Math.max(MIN_GAP_FLOOR, Math.floor(width * MIN_GAP_FRACTION))
  const vGap = Math.max(MIN_GAP_FLOOR, Math.floor(height * MIN_GAP_FRACTION))
  const hPeakLimit = Math.floor(height * MAX_BLEED_PEAK_INK_FRACTION)
  const vPeakLimit = Math.floor(width * MAX_BLEED_PEAK_INK_FRACTION)

  // Left edge: scan columns from 0 rightward
  const leftScanEnd = Math.floor(width * SCAN_LIMIT_FRACTION)
  const leftResult = findBleedGap(
    (pos) => countColInk(gray, width, height, pos),
    0, leftScanEnd, 1, width, hGap, hPeakLimit,
  )
  if (leftResult !== null) {
    newLeft = Math.max(0, leftResult - PADDING)
    bleedDetected.left = true
  }

  // Right edge: scan columns from width-1 leftward
  const rightScanEnd = width - 1 - Math.floor(width * SCAN_LIMIT_FRACTION)
  const rightResult = findBleedGap(
    (pos) => countColInk(gray, width, height, pos),
    width - 1, rightScanEnd, -1, width, hGap, hPeakLimit,
  )
  if (rightResult !== null) {
    newRight = Math.min(width, rightResult + PADDING)
    bleedDetected.right = true
  }

  // Top edge: scan rows from 0 downward
  const topScanEnd = Math.floor(height * SCAN_LIMIT_FRACTION)
  const topResult = findBleedGap(
    (pos) => countRowInk(gray, width, pos),
    0, topScanEnd, 1, height, vGap, vPeakLimit,
    (start, size) => start >= MIN_HEADER_MARGIN && size >= MIN_HEADER_HEIGHT,
  )
  if (topResult !== null) {
    newTop = Math.max(0, topResult - PADDING)
    bleedDetected.top = true
  }

  // Bottom edge: scan rows from height-1 upward
  const bottomScanEnd = height - 1 - Math.floor(height * SCAN_LIMIT_FRACTION)
  const bottomResult = findBleedGap(
    (pos) => countRowInk(gray, width, pos),
    height - 1, bottomScanEnd, -1, height, vGap, vPeakLimit,
  )
  if (bottomResult !== null) {
    newBottom = Math.min(height, bottomResult + PADDING)
    bleedDetected.bottom = true
  }

  return {
    crop: {
      left: newLeft,
      top: newTop,
      width: Math.max(1, newRight - newLeft),
      height: Math.max(1, newBottom - newTop),
    },
    bleedDetected,
    zones: [],
  }
}

type ScanState = "seeking_ink" | "in_ink" | "in_gap"

/**
 * Scan from `start` toward `end` looking for the bleed pattern:
 * [optional margin] → [ink zone] → [gap of ≥ minGap empty positions] → [ink].
 *
 * Returns the position of the first ink after the gap (new content edge),
 * or null if no bleed pattern found. `isOwnPrint` says that a strip at this
 * position, of this size, belongs to the page.
 */
function findBleedGap(
  countInk: (pos: number) => number,
  start: number,
  end: number,
  direction: 1 | -1,
  totalSpan: number,
  minGap: number,
  peakInkLimit: number,
  isOwnPrint: (inkStart: number, size: number) => boolean = () => false,
): number | null {
  let state: ScanState = "seeking_ink"
  let inkStart = -1
  let inkEnd = -1
  let gapCount = 0
  let internalGaps = 0
  let peakInk = 0

  for (
    let pos = start;
    direction > 0 ? pos <= end : pos >= end;
    pos += direction
  ) {
    const inkCount = countInk(pos)
    const hasInk = inkCount >= MIN_INK_PIXELS

    switch (state) {
      case "seeking_ink":
        if (hasInk) {
          inkStart = pos
          inkEnd = pos
          peakInk = inkCount
          state = "in_ink"
        }
        break

      case "in_ink":
        if (hasInk) {
          inkEnd = pos
          if (inkCount > peakInk) peakInk = inkCount
        } else {
          gapCount = 1
          state = "in_gap"
        }
        break

      case "in_gap":
        if (!hasInk) {
          gapCount++
        } else {
          if (gapCount >= minGap) {
            // Verify the bleed fragment is small enough and not a
            // multi-band publisher header.
            const bleedSize = Math.abs(inkEnd - inkStart) + 1
            if (bleedSize / totalSpan > MAX_BLEED_FRACTION) return null
            if (isOwnPrint(inkStart, bleedSize)) return null
            if (internalGaps > MAX_INTERNAL_GAPS_FOR_BLEED) return null
            // Peak-ink check (density guard against publisher headers)
            // can be bypassed when two things hold together: the gap to
            // main content is wide, AND the candidate is substantial
            // relative to that gap (a multi-line strip, not a one-line
            // header floating in whitespace).
            const strongGap = gapCount >= totalSpan * STRONG_BLEED_GAP_FRACTION
            const substantialCandidate =
              bleedSize >= gapCount * MIN_BLEED_SIZE_TO_GAP_RATIO
            const bypassPeakInk = strongGap && substantialCandidate
            if (!bypassPeakInk && peakInk > peakInkLimit) return null
            return pos // first ink after the gap = new content edge
          }
          // Gap too small — still part of the same ink zone, but record
          // the small gap. A real bleed fragment is one continuous run;
          // a publisher header has several text bands joined by small
          // gaps that we'd otherwise absorb silently.
          inkEnd = pos
          if (inkCount > peakInk) peakInk = inkCount
          state = "in_ink"
          internalGaps++
        }
        break
    }
  }

  return null
}

/** Count dark pixels in a row. */
function countRowInk(gray: Uint8Array, width: number, y: number): number {
  const offset = y * width
  let count = 0
  for (let x = 0; x < width; x++) {
    if (gray[offset + x] < INK_THRESHOLD) count++
  }
  return count
}

/** Count dark pixels in a column. */
function countColInk(
  gray: Uint8Array,
  width: number,
  height: number,
  x: number,
): number {
  let count = 0
  for (let y = 0; y < height; y++) {
    if (gray[y * width + x] < INK_THRESHOLD) count++
  }
  return count
}
