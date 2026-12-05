/**
 * Edge-line trimming: leave out a thin line that runs along the page outside
 * all of its content.
 *
 * A sheet smaller than the scanner glass shows its own paper edge in the scan:
 * a hairline right across the sheet, a little below the footer (or beside the
 * music), often slightly slanted. The crop reads it as the outermost content,
 * so it stayed in the cleaned page as a line under everything.
 *
 * Walking inward from each edge of the crop, the outermost ink is such a line
 * when all of this holds:
 *
 *  - the band of inked rows is shallow (a hairline, plus the rows a small
 *    slant spreads it over),
 *  - behind it comes a white gap before the real content starts,
 *  - in the band the ink is one unbroken stroke: almost every column in its
 *    reach is inked, no column is inked deeper than a hairline, and the
 *    stroke follows one straight line,
 *  - the stroke spans most of the crop, or it is shorter but runs out through
 *    the padding at one side, past where the content ends. A paper edge often
 *    shows over part of the sheet only (a slanted sheet), but it starts at
 *    the sheet's corner, outside the print. A line that belongs to the music
 *    (a pedal line, an ending bracket) stays inside the staff's width.
 *
 * Text fails the stroke test (gaps between words and letters, strokes of
 * different depth), and so do a hairpin and a one-line percussion staff with
 * notes on it. A staff fails the gap test (its next line is a few rows away)
 * and so does a drawn frame (its sides run through the gap).
 *
 * A line that touches the content (a slanted paper edge running into the
 * footer) has no gap and is left alone: a crop cannot take it out.
 *
 * The new edge sits just inside the line, or at the usual padding from the
 * content behind it when that is closer.
 */

import type { CropBox } from "./types.js"
import { PADDING } from "./crop.js"

/**
 * Pixel value below which a pixel counts as ink here. Higher than the crop's
 * 200: a paper edge is a soft grey stroke, and at analysis size parts of it
 * are lighter than print.
 */
const LINE_INK_THRESHOLD = 225
/** Ink pixels a row needs to be part of the band (or to end the gap). */
const MIN_ROW_INK = 3
/** Deepest band (rows at analysis size) still read as one line: about 1.2° of slant across the page. */
const MAX_BAND_ROWS = 16
/** White rows needed behind the band. Staff lines sit 3 to 5 rows apart at analysis size. */
const MIN_GAP_ROWS = 8
/** Stray ink pixels allowed in those gap rows together (dust). A frame's side adds one per row. */
const MAX_GAP_INK = 5
/** A stroke that spans this share of the crop is a line whatever its ends do. */
const MIN_SPAN_FRACTION = 0.6
/** Shortest stroke (columns) read as a line when it runs out past the content. */
const MIN_OVERHANG_REACH = 20
/**
 * A shorter stroke must come this close (columns) to the side of the crop.
 * The content ends a padding (25) further in, so the stroke sticks out of it
 * by at least 15.
 */
const MAX_SIDE_DISTANCE = 10
/** Share of the columns inside the span that must be inked. */
const MIN_FILL = 0.8
/** Deepest ink per column (rows) for a hairline. */
const MAX_STROKE_DEPTH = 3
/** Share of inked columns that may be deeper than that (a speck on the line). */
const MAX_DEEP_COLUMNS = 0.03
/** How far (rows) a column's ink may sit from the fitted straight line. */
const MAX_LINE_RESIDUAL = 1.5
/** Share of inked columns that may sit further off. */
const MAX_OFF_LINE_COLUMNS = 0.03

type Edge = "top" | "bottom" | "left" | "right"

/**
 * Move each crop edge inside a hairline that runs along it outside the
 * content. Edges without one are returned unchanged.
 */
export function trimEdgeLines(
  gray: Uint8Array,
  width: number,
  height: number,
  crop: CropBox,
): CropBox {
  let left = crop.left
  let top = crop.top
  let right = Math.min(width, crop.left + crop.width)
  let bottom = Math.min(height, crop.top + crop.height)

  // `depth` counts rows inward from the edge, `along` runs along the edge.
  const view = (edge: Edge) => {
    const horizontal = edge === "top" || edge === "bottom"
    const span = horizontal ? right - left : bottom - top
    const depthMax = horizontal ? bottom - top : right - left
    const ink = (depth: number, along: number): boolean => {
      const x = horizontal ? left + along : edge === "left" ? left + depth : right - 1 - depth
      const y = horizontal ? (edge === "top" ? top + depth : bottom - 1 - depth) : top + along
      return gray[y * width + x] < LINE_INK_THRESHOLD
    }
    return { span, depthMax, ink }
  }

  for (const edge of ["top", "bottom", "left", "right"] as const) {
    const { span, depthMax, ink } = view(edge)
    // A crop pushed against the image border has no padding there, so a
    // stroke that reaches that side does not stick out of the content.
    const horizontal = edge === "top" || edge === "bottom"
    const sidePadded = horizontal
      ? { start: left > 0, end: right < width }
      : { start: top > 0, end: bottom < height }
    const trim = findEdgeLine(span, depthMax, ink, sidePadded)
    if (trim === null) continue
    if (edge === "top") top += trim
    else if (edge === "bottom") bottom -= trim
    else if (edge === "left") left += trim
    else right -= trim
  }

  return {
    left,
    top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  }
}

/**
 * How many rows to take off this edge, or null when its outermost ink is not
 * a hairline with a white gap behind it.
 */
function findEdgeLine(
  span: number,
  depthMax: number,
  ink: (depth: number, along: number) => boolean,
  /** Whether the crop has its padding at the start and the end of the span. */
  sidePadded: { start: boolean; end: boolean },
): number | null {
  if (span < 20) return null
  const rowInk = (depth: number): number => {
    let n = 0
    for (let a = 0; a < span; a++) if (ink(depth, a)) n++
    return n
  }

  // The band: from the first inked row to the last one before a white row.
  let bandStart = -1
  for (let d = 0; d < depthMax; d++) {
    if (rowInk(d) >= MIN_ROW_INK) {
      bandStart = d
      break
    }
  }
  if (bandStart < 0) return null
  let bandEnd = bandStart
  while (bandEnd + 1 < depthMax && rowInk(bandEnd + 1) >= MIN_ROW_INK) {
    bandEnd++
    if (bandEnd - bandStart + 1 > MAX_BAND_ROWS) return null
  }

  // The gap behind it: white, apart from a little dust.
  if (bandEnd + MIN_GAP_ROWS >= depthMax) return null
  let gapInk = 0
  for (let d = bandEnd + 1; d <= bandEnd + MIN_GAP_ROWS; d++) gapInk += rowInk(d)
  if (gapInk > MAX_GAP_INK) return null

  // The stroke: per column, how deep the ink is and where its middle sits.
  const depthOf = new Int32Array(span)
  const middle = new Float64Array(span)
  let first = -1
  let last = -1
  let inked = 0
  for (let a = 0; a < span; a++) {
    let n = 0
    let sum = 0
    for (let d = bandStart; d <= bandEnd; d++) {
      if (ink(d, a)) {
        n++
        sum += d
      }
    }
    depthOf[a] = n
    if (n === 0) continue
    middle[a] = sum / n
    if (first < 0) first = a
    last = a
    inked++
  }
  if (inked === 0) return null
  const reach = last - first + 1
  if (reach < span * MIN_SPAN_FRACTION) {
    const overhangs =
      (sidePadded.start && first <= MAX_SIDE_DISTANCE) ||
      (sidePadded.end && last >= span - 1 - MAX_SIDE_DISTANCE)
    if (!overhangs || reach < MIN_OVERHANG_REACH) return null
  }
  if (inked < reach * MIN_FILL) return null

  let deep = 0
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  for (let a = first; a <= last; a++) {
    if (depthOf[a] === 0) continue
    if (depthOf[a] > MAX_STROKE_DEPTH) deep++
    sx += a
    sy += middle[a]
    sxx += a * a
    sxy += a * middle[a]
  }
  if (deep > inked * MAX_DEEP_COLUMNS) return null
  const denom = inked * sxx - sx * sx
  const slope = denom === 0 ? 0 : (inked * sxy - sx * sy) / denom
  const offset = (sy - slope * sx) / inked
  let offLine = 0
  for (let a = first; a <= last; a++) {
    if (depthOf[a] === 0) continue
    if (Math.abs(middle[a] - (slope * a + offset)) > MAX_LINE_RESIDUAL) offLine++
  }
  if (offLine > inked * MAX_OFF_LINE_COLUMNS) return null

  // Cut just inside the line, or keep the usual padding around the content
  // behind it when that leaves less.
  let content = -1
  for (let d = bandEnd + 1; d < depthMax; d++) {
    if (rowInk(d) >= MIN_ROW_INK) {
      content = d
      break
    }
  }
  if (content < 0) return null
  return Math.max(bandEnd + 1, content - PADDING)
}
