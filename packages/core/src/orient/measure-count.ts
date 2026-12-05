/**
 * Spike (shelved — see docs/ideas/measure-count-completeness.md): estimate
 * the number of measures (Norwegian "takter") on a page by counting visible
 * barlines per staff system.
 *
 * Premise: every voice plays the same piece, so the total measure count must
 * be equal across voices regardless of how dense each part is laid out. A
 * voice that comes up short in measure count is missing pages — a stronger
 * signal than the staff-system proxy currently used in
 * `voice-completeness.ts`, which only flags the outliers.
 *
 * Approach:
 *   1. Find staff-system y-bands using the same `projectionProfile` pass as
 *      `staff-count.ts`, but at a single high-resolution width so individual
 *      staff lines stay resolved.
 *   2. Slightly expand each band vertically so barlines that overhang the
 *      top/bottom staff lines stay inside the analysis region.
 *   3. Within each band, build a `longestRun[x]` array of the longest
 *      contiguous vertical ink run per column. Columns whose run covers
 *      most of the staff height are "barline candidate columns".
 *   4. Group consecutive barline columns into runs. Each run is one barline
 *      (1–3 columns wide for normal barlines; thicker for double / final bars).
 *
 * Multi-measure rests (the "8" or "16" written above a horizontal rest block)
 * are NOT yet handled. Band parts use them heavily, so the raw barline count
 * still under-reports for any voice with rests. The next step is to detect
 * the rest-block + digit pair and add its multiplier to the measure count.
 *
 * Output: a per-staff barline count plus the page total. The caller decides
 * how to compare totals across voices.
 */

import sharp from "sharp"
import { projectionProfile } from "@notegruva/image"

const ANALYSIS_WIDTH = 1600

const INK_THRESHOLD = 200

/**
 * Per-row ink fraction at or above which a row is treated as a STAFF LINE.
 * Staff lines span ~90 % of the music's horizontal extent on a clean scan,
 * but they often fade to 30–40 % on header-heavy first pages (engraving on
 * lighter paper, scanner gradient, ink starvation). 0.30 keeps the line
 * detector working through those fades while still sitting well above the
 * note-stem / dynamics noise floor.
 */
const STAFF_LINE_INK_FRACTION = 0.3

/**
 * Two adjacent staff-line rows (or thin ink bands) are part of the same
 * physical staff line when their vertical centers are within this many
 * pixels. Staff lines are 1–3 px thick at AW=1600.
 */
const MAX_STAFF_LINE_THICKNESS = 4

/**
 * Min/max vertical gap between consecutive staff lines within ONE staff.
 * At AW=1600, lines sit ~10–15 px apart depending on engraver / scan DPI.
 */
const MIN_STAFF_LINE_PITCH = 6
const MAX_STAFF_LINE_PITCH = 22

/** Number of lines a complete staff has. */
const STAFF_LINES_PER_STAFF = 5

/**
 * Minimum lines a cluster needs to be accepted as a staff. Real scans
 * routinely lose one of the five staff lines to fade or ink banding, so
 * accepting 4-line clusters recovers a lot of staves that would otherwise
 * be dropped. The missing line is inferred from cluster pitch so callers
 * get a consistent top/bottom that spans the full 4 × pitch staff height.
 */
const STAFF_LINES_MIN = 4

/**
 * A barline column must span at least this fraction of the detected staff
 * height. Note stems usually peak around 0.55–0.75 × staff height; a true
 * barline runs the full staff (≥ 0.95). Some scanned barlines lose a pixel
 * or two at the edge so we don't demand 1.0.
 */
const BARLINE_HEIGHT_FRACTION = 0.85

/**
 * Two barline-column runs separated by less than this many columns are
 * merged. Real double-bar pairs sit 4–8 px apart at AW=1600; anything closer
 * is part of the same physical bar.
 */
const BARLINE_MERGE_GAP_PX = 3

/**
 * Min/max thickness of a multi-measure rest's main bar, expressed as
 * fractions of one staff-line pitch (the distance between adjacent staff
 * lines). Different publishers use thinner or thicker H-bars: thin engravers
 * print bars about half a staff space tall, thick engravers around one full
 * space. The minimum is held a bit above "middle staff line + 1px of slur
 * ink" so a slur tangent to the line doesn't read as a thin bar.
 */
const REST_BAR_MIN_THICKNESS_FRACTION = 0.4
const REST_BAR_MAX_THICKNESS_FRACTION = 1.4

/**
 * The rest bar's vertical center may drift by at most this fraction of
 * staff-line pitch before we stop treating the column as a rest candidate.
 * Two values: a tight budget for a known 5-line staff (the middle is
 * exactly midway) and a wider one for 4-line clusters (where the missing
 * line could push the staff midpoint up to 0.5 × pitch off-center). The
 * tight value is critical for rejecting beams that brush the middle staff
 * line — those typically sit 2–3 px above or below it and would slip
 * through a wide drift.
 */
const REST_BAR_CENTER_DRIFT_FRACTION_FULL = 0.25
const REST_BAR_CENTER_DRIFT_FRACTION_PARTIAL = 0.65

/**
 * Outside the rest bar, the rest of the staff height should be near empty.
 * The only ink we expect is the four other staff lines crossing through the
 * column. Allowing up to 10 px of outside ink at AW=1600 covers four 2-px
 * staff lines plus a slim margin for staff-line darkening or scan noise.
 */
const REST_BAR_OUTSIDE_INK_MAX_PX = 10

/**
 * Minimum width of a rest-block run, in resampled pixels. Multi-measure
 * rests span an entire measure of music. Even tightly-engraved 2-measure
 * rests come in well above 60 px at AW=1600. Anything narrower than this is
 * a tie/slur/beam tangent — visually thin, never the full bar of a real
 * multi-measure rest.
 */
const REST_BAR_MIN_WIDTH_PX = 60

/**
 * Two adjacent rest-block runs separated by no more than this gap are
 * merged. Real rests are continuous; the gap budget only covers 1–2 px of
 * scanner banding or ink starvation in the middle of the bar. Anything
 * wider is more often a slur dropping in and out of midY than a single
 * rest splitting.
 */
const REST_BAR_MERGE_GAP_PX = 2

/**
 * Within a merged rest-block run, this fraction of the columns must have
 * passed the per-column rest-bar check. A real rest bar is fully solid:
 * every column should pass. A slur or beam that brushes the middle staff
 * line passes the check sporadically; the merge gap stitches a few pieces
 * together but the density stays low. 0.85 keeps both worlds apart.
 */
const REST_BAR_MIN_COLUMN_DENSITY = 0.85

export interface StaffBarlines {
  /** Y-pixel range (analysis resolution) of the staff. */
  top: number
  bottom: number
  /** Number of barline runs detected within this staff. */
  count: number
  /** Multi-measure rest blocks detected within this staff, left to right. */
  restBlocks: RestBlock[]
}

export interface RestBlock {
  /** X-pixel range (analysis resolution) of the rest's main bar. */
  left: number
  right: number
  /** Width in resampled pixels of the main bar. */
  width: number
}

export interface MeasureCountResult {
  /** Sum of barline counts across all detected staves. */
  totalBarlines: number
  /** Number of staff systems contributing to the count. */
  staffCount: number
  /** Sum of multi-measure-rest blocks across all detected staves. */
  totalRestBlocks: number
  staves: StaffBarlines[]
  /** Analysis-resolution width used to compute pixel-space coordinates. */
  analysisWidth: number
  /** Analysis-resolution height. */
  analysisHeight: number
}

export async function detectMeasureCount(
  buf: Buffer,
): Promise<MeasureCountResult> {
  const empty: MeasureCountResult = {
    totalBarlines: 0,
    staffCount: 0,
    totalRestBlocks: 0,
    staves: [],
    analysisWidth: 0,
    analysisHeight: 0,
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

  // Stage 1: locate staff systems by spotting the staff-line pattern. A
  // staff is five thin horizontal lines that each span most of the page
  // width. Note stems, beams, dynamics, and tied notes between staves all
  // contribute ink at low row-fractions; the staff lines themselves clear
  // 40 % easily. Picking rows by the absolute ink-fraction threshold gives
  // us each staff line as a separate spike — clustering five evenly-spaced
  // spikes into one staff then sidesteps the band-merging problem.
  const profile = projectionProfile(gray, w, h, 0, INK_THRESHOLD)
  const staffLineCutoff = w * STAFF_LINE_INK_FRACTION

  // Collapse runs of consecutive high-ink rows into single "line centers".
  const lineCenters: number[] = []
  let runStart = -1
  for (let y = 0; y <= h; y++) {
    const isLine = y < h && profile[y] > staffLineCutoff
    if (isLine && runStart < 0) runStart = y
    else if (!isLine && runStart >= 0) {
      const runEnd = y
      const thickness = runEnd - runStart
      // Cap thickness — anything fatter than a staff line is bold typography
      // (rehearsal mark backgrounds, multi-measure rest blocks, decorative
      // bars). Splitting that into its own staff line would create spurious
      // staves; instead, drop it.
      if (thickness <= MAX_STAFF_LINE_THICKNESS + 2) {
        lineCenters.push(Math.round((runStart + runEnd - 1) / 2))
      }
      runStart = -1
    }
  }

  // Group line centers into staves. Walk the sorted list, starting a new
  // staff cluster whenever the gap to the previous line falls outside
  // [MIN_STAFF_LINE_PITCH, MAX_STAFF_LINE_PITCH]. Clusters of 4 or 5 lines
  // become a staff; smaller clusters are noise and dropped. A 4-line
  // cluster's top/bottom is whatever was detected — the rest detector
  // tolerates the 0.5 × pitch off-centering this creates by using a wider
  // center-drift budget.
  const staves: Array<{ top: number; bottom: number; lineCount: number }> = []
  let cluster: number[] = []
  const finalizeCluster = (): void => {
    if (cluster.length >= STAFF_LINES_MIN) {
      staves.push({
        top: cluster[0],
        bottom: cluster[cluster.length - 1],
        lineCount: cluster.length,
      })
    }
    cluster = []
  }
  for (const y of lineCenters) {
    if (cluster.length === 0) {
      cluster.push(y)
      continue
    }
    const gap = y - cluster[cluster.length - 1]
    if (gap < MIN_STAFF_LINE_PITCH || gap > MAX_STAFF_LINE_PITCH) {
      finalizeCluster()
      cluster.push(y)
    } else {
      cluster.push(y)
    }
  }
  finalizeCluster()

  if (staves.length === 0) return empty

  // Stage 2: count barlines and rest blocks per staff.
  const staffBarlines: StaffBarlines[] = []
  let total = 0
  let totalRestBlocks = 0
  for (const staff of staves) {
    const staffHeight = staff.bottom - staff.top
    // Pitch is the average gap between adjacent lines in this cluster, so
    // 4-line clusters get a pitch derived from 3 gaps and 5-line clusters
    // from 4. Using STAFF_LINES_PER_STAFF here would shrink pitch by 25 %
    // on 4-line clusters and miss real rest bars.
    const staffLinePitch = staffHeight / Math.max(1, staff.lineCount - 1)
    const minBarHeight = Math.max(
      8,
      Math.round(staffHeight * BARLINE_HEIGHT_FRACTION),
    )

    // Expand the band slightly so barlines that overhang the staff edges
    // (clef stems, voice-1 stems above, voice-2 stems below) stay in view.
    const yStart = Math.max(0, staff.top - 2)
    const yEnd = Math.min(h, staff.bottom + 2)

    const longestRun = new Uint16Array(w)
    for (let x = 0; x < w; x++) {
      let best = 0
      let cur = 0
      for (let y = yStart; y < yEnd; y++) {
        if (gray[y * w + x] < INK_THRESHOLD) {
          cur++
          if (cur > best) best = cur
        } else {
          cur = 0
        }
      }
      longestRun[x] = best
    }

    // Group consecutive barline-candidate columns. Allow small inter-column
    // gaps (≤ BARLINE_MERGE_GAP_PX) so a 2-column-wide bar with a 1-px
    // antialiasing gap still reads as one run.
    let runCount = 0
    let inRun = false
    let gapTrail = 0
    for (let x = 0; x < w; x++) {
      const isBarCol = longestRun[x] >= minBarHeight
      if (isBarCol) {
        if (!inRun) {
          runCount++
          inRun = true
        }
        gapTrail = 0
      } else if (inRun) {
        gapTrail++
        if (gapTrail > BARLINE_MERGE_GAP_PX) {
          inRun = false
          gapTrail = 0
        }
      }
    }

    const restBlocks = findRestBlocks(
      gray,
      w,
      h,
      staff.top,
      staff.bottom,
      staffLinePitch,
      staff.lineCount === STAFF_LINES_PER_STAFF,
    )

    staffBarlines.push({
      top: staff.top,
      bottom: staff.bottom,
      count: runCount,
      restBlocks,
    })
    total += runCount
    totalRestBlocks += restBlocks.length
  }

  return {
    totalBarlines: total,
    staffCount: staves.length,
    totalRestBlocks,
    staves: staffBarlines,
    analysisWidth: w,
    analysisHeight: h,
  }
}

/**
 * Locate multi-measure rest blocks within one staff.
 *
 * Visual signature: a solid horizontal bar centered on the staff's middle
 * line. Thickness varies by engraver — some publishers (Belwin, Hal Leonard)
 * print a thin bar ~½ a staff space tall; others print up to one full space.
 * End caps may or may not be present and are too subtle to rely on. Above
 * the staff sits a numeric multiplier, read separately by the caller.
 *
 * Per-column detection: find the contiguous vertical ink run that contains
 * the staff's middle Y. A rest-bar column has that run's length in the
 * [thin, thick] band-thickness range AND no other meaningful ink elsewhere
 * in the staff (staff lines themselves are budgeted for). Stems and beams
 * extend the centered run far past one staff space; note heads off the
 * middle line never have the centered run touch midY at all.
 */
function findRestBlocks(
  gray: Uint8Array,
  w: number,
  h: number,
  staffTop: number,
  staffBottom: number,
  staffLinePitch: number,
  fullStaff: boolean,
): RestBlock[] {
  const staffMidY = Math.round((staffTop + staffBottom) / 2)
  const minThickness = Math.max(
    2,
    Math.round(staffLinePitch * REST_BAR_MIN_THICKNESS_FRACTION),
  )
  const maxThickness = Math.max(
    minThickness + 1,
    Math.round(staffLinePitch * REST_BAR_MAX_THICKNESS_FRACTION),
  )
  const driftFraction = fullStaff
    ? REST_BAR_CENTER_DRIFT_FRACTION_FULL
    : REST_BAR_CENTER_DRIFT_FRACTION_PARTIAL
  const maxCenterDrift = Math.max(1, Math.round(staffLinePitch * driftFraction))

  const staffYStart = Math.max(0, staffTop)
  const staffYEnd = Math.min(h, staffBottom)

  // Pass 1: per-column, find the ink run that crosses staffMidY (if any) and
  // measure (a) its length and center, (b) any other ink in the staff that
  // doesn't belong to that run. The "other ink" budget allows for the four
  // staff lines crossing the column outside the rest bar.
  const isRestCol = new Uint8Array(w)
  for (let x = 0; x < w; x++) {
    if (gray[staffMidY * w + x] >= INK_THRESHOLD) continue

    let runTop = staffMidY
    while (runTop > staffYStart && gray[(runTop - 1) * w + x] < INK_THRESHOLD) {
      runTop--
    }
    let runBottom = staffMidY
    while (
      runBottom < staffYEnd - 1 &&
      gray[(runBottom + 1) * w + x] < INK_THRESHOLD
    ) {
      runBottom++
    }
    const runLength = runBottom - runTop + 1
    if (runLength < minThickness || runLength > maxThickness) continue
    const runCenter = (runTop + runBottom) / 2
    if (Math.abs(runCenter - staffMidY) > maxCenterDrift) continue

    let otherInk = 0
    for (let y = staffYStart; y < runTop; y++) {
      if (gray[y * w + x] < INK_THRESHOLD) otherInk++
    }
    for (let y = runBottom + 1; y < staffYEnd; y++) {
      if (gray[y * w + x] < INK_THRESHOLD) otherInk++
    }
    if (otherInk > REST_BAR_OUTSIDE_INK_MAX_PX) continue

    isRestCol[x] = 1
  }

  // Pass 2: group contiguous rest-bar columns into runs, allowing small
  // mid-bar dropouts. Filter by minimum width and column density to
  // suppress slur-tangent false matches.
  const blocks: RestBlock[] = []
  let runStart = -1
  let runRestCols = 0
  let gapTrail = 0
  const finalizeRun = (right: number): void => {
    if (runStart < 0) return
    const width = right - runStart
    if (width >= REST_BAR_MIN_WIDTH_PX) {
      const density = width > 0 ? runRestCols / width : 0
      if (density >= REST_BAR_MIN_COLUMN_DENSITY) {
        blocks.push({ left: runStart, right, width })
      }
    }
    runStart = -1
    runRestCols = 0
    gapTrail = 0
  }
  for (let x = 0; x < w; x++) {
    if (isRestCol[x]) {
      if (runStart < 0) runStart = x
      runRestCols++
      gapTrail = 0
    } else if (runStart >= 0) {
      gapTrail++
      if (gapTrail > REST_BAR_MERGE_GAP_PX) {
        finalizeRun(x - gapTrail)
      }
    }
  }
  finalizeRun(w - gapTrail)

  return blocks
}
