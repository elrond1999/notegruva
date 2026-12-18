/**
 * Skew angle detection from OCR bounding boxes.
 *
 * Each PaddleOCR text line has a 4-point bounding box:
 *   [top-left, top-right, bottom-right, bottom-left]
 *
 * The angle of the top edge (top-left → top-right) gives the text line's
 * rotation relative to horizontal.
 *
 * Only the v4 fallback engine gives turned boxes. The v5 engine's boxes are
 * upright (`paddle.ts` builds them from x, y, width and height), so on its
 * lines the answer is 0 at any tilt: "not measured", not "level".
 *
 * Filters aggressively to only use genuine text labels:
 * - Minimum text length (filters "p", "mp", "24" etc.)
 * - Minimum bounding box width (geometric precision)
 * - Maximum width fraction (filters merged multi-word spans that lose precision)
 * - High confidence only
 */

import type { PaddleLine } from "@notegruva/ocr"

/** Minimum number of qualifying lines to trust the result. */
const MIN_LINES = 2

/** Minimum OCR confidence. */
const MIN_CONFIDENCE = 0.6

/** Minimum text length — filters tiny labels like "p", "mp", "ff". */
const MIN_TEXT_LENGTH = 4

/** Minimum horizontal span (px) for geometric precision. */
const MIN_LINE_WIDTH = 50

/**
 * Maximum width as fraction of the widest line.
 * Lines spanning most of the page are usually merged multi-word fragments
 * whose bounding box angles don't reflect true text tilt.
 */
const MAX_WIDTH_FRACTION = 0.6

/**
 * Minimum horizontal span (px) to be considered a "wide" line.
 * Wide lines are geometrically more precise and get extra weight.
 */
const WIDE_LINE_WIDTH = 100

/** Maximum absolute skew to return (degrees). */
const MAX_SKEW = 15

/**
 * Estimate skew angle from OCR bounding boxes.
 *
 * Returns the angle in degrees, or null if there aren't enough lines.
 */
export function detectSkewFromOcrLines(lines: PaddleLine[]): number | null {
  // Collect candidates with their widths
  const candidates: { angle: number; width: number }[] = []
  let maxWidth = 0

  for (const line of lines) {
    if (!line.box || line.box.length < 4) continue
    if (line.mean < MIN_CONFIDENCE) continue
    if (line.text.length < MIN_TEXT_LENGTH) continue

    const [tl, tr] = line.box
    const dx = tr[0] - tl[0]
    const dy = tr[1] - tl[1]

    if (Math.abs(dx) < MIN_LINE_WIDTH) continue

    const angleDeg = Math.atan2(dy, dx) * (180 / Math.PI)
    if (Math.abs(angleDeg) > MAX_SKEW) continue

    candidates.push({ angle: angleDeg, width: Math.abs(dx) })
    if (Math.abs(dx) > maxWidth) maxWidth = Math.abs(dx)
  }

  // Filter out overly wide merged spans
  const widthCutoff = maxWidth * MAX_WIDTH_FRACTION
  let filtered = candidates.filter((c) => c.width <= widthCutoff)

  // If too aggressive, fall back to all candidates
  if (filtered.length < MIN_LINES) filtered = candidates

  if (filtered.length < MIN_LINES) return null

  // Remove angle outliers via MAD (median absolute deviation).
  // Short music labels often have noisy bounding boxes — one bad angle
  // can dominate the weighted median when there are only a few lines.
  filtered = filterAngleOutliers(filtered)

  if (filtered.length < MIN_LINES) return null

  // Use width-weighted median: wider lines have more precise geometry.
  // Duplicate each angle proportional to its width bucket.
  const angles = weightedMedian(filtered)
  return Math.round(angles * 10) / 10
}

/**
 * MAD-based outlier filter for OCR angle candidates.
 *
 * Computes the median angle (unweighted) and the median absolute
 * deviation (MAD). Candidates whose angle deviates more than
 * MAD_MULTIPLIER × MAD from the median are removed.
 *
 * Uses the standard normal consistency constant (1.4826) so that
 * MAD_MULTIPLIER = 3 roughly corresponds to a 3-sigma threshold.
 */
const MAD_MULTIPLIER = 3
const MAD_SCALE = 1.4826
const MIN_MAD_THRESHOLD = 0.5

function filterAngleOutliers(
  items: { angle: number; width: number }[],
): { angle: number; width: number }[] {
  if (items.length < 3) return items

  const sorted = items.map((i) => i.angle).sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median =
    sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid]

  const deviations = sorted.map((a) => Math.abs(a - median)).sort((a, b) => a - b)
  const madMid = Math.floor(deviations.length / 2)
  const mad =
    deviations.length % 2 === 0
      ? (deviations[madMid - 1] + deviations[madMid]) / 2
      : deviations[madMid]

  const threshold = Math.max(MIN_MAD_THRESHOLD, MAD_MULTIPLIER * MAD_SCALE * mad)
  return items.filter((i) => Math.abs(i.angle - median) <= threshold)
}

/**
 * Width-weighted median: wider text lines get more influence because
 * their bounding-box angle is geometrically more precise.
 *
 * Lines wider than WIDE_LINE_WIDTH get weight 3, others get weight 1.
 * We expand into a virtual array and take the median of that.
 */
function weightedMedian(
  items: { angle: number; width: number }[],
): number {
  const expanded: number[] = []
  for (const item of items) {
    const weight = item.width >= WIDE_LINE_WIDTH ? 3 : 1
    for (let i = 0; i < weight; i++) expanded.push(item.angle)
  }
  expanded.sort((a, b) => a - b)
  const mid = Math.floor(expanded.length / 2)
  return expanded.length % 2 === 0
    ? (expanded[mid - 1] + expanded[mid]) / 2
    : expanded[mid]
}
