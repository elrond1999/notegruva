/**
 * Shadow trimming: tighten crop edges when the buffer outside content
 * is filled by shadow (or off-white cover-paper margin) cast by a page
 * resting on a stack — and additionally trim narrow ink-dense "strip"
 * bands (e.g. a booklet spine visible at the edge of a cover scan)
 * that sit between a thin white gap and the real content.
 *
 * Topologies handled (walking inward from each edge of the crop):
 *   right edge of a cover:    [shadow][content]                          → snap to content
 *   bottom of a cover:        [white][shadow][white][content]            → snap to content
 *   left edge of a booklet:   [white][STRIP][white-gap][content]         → snap past strip
 *   left edge of a booklet:   [STRIP][white-gap][content]                → snap past strip
 *   top of a cover w/ band:   [shadow][STRIP][white-gap][content]        → snap past strip
 *   clean scan, no shadow:    [white][content]                           → no-op
 *
 * Each row/column is classified as WHITE (mean brightness > MAX_SHADOW),
 * SHADOW (mean ≤ MAX_SHADOW with negligible ink) or CONTENT (ink density
 * > MAX_INK_DENSITY).
 *
 * Stop conditions while walking inward:
 *  1. CONTENT after a substantial SHADOW band (≥ MIN_SHADOW_RUN contiguous
 *     rows/cols): snap inclusive edge to the content row/col. Both
 *     [shadow→content] and [white→shadow→white→content] topologies trim all
 *     the way to content — the off-white cover-paper margin is treated the
 *     same as shadow and trimmed away, since it visually reads as a gray
 *     strip outside the page. The contiguous-run requirement keeps a thin
 *     scanner-edge gradient (a few rows of mean ~240 from a sensor falloff)
 *     from being mistaken for a real stack shadow and snapping past the
 *     actual white margin into the page header.
 *  2. CONTENT first (no shadow seen) but followed by ≥ MIN_WHITE_AFTER_STRIP
 *     consecutive WHITE rows/cols and then more CONTENT: the original CONTENT
 *     was actually a thin spine/binding STRIP. Snap inclusive edge to the
 *     post-gap content. Strip width is bounded by MAX_STRIP_FRACTION and the
 *     search distance for the post-gap content is bounded by
 *     MAX_POST_STRIP_FRACTION of the dimension.
 *  3. CONTENT without any SHADOW seen and no post-gap content found: no-op.
 *     The existing crop padding is genuine white margin and is preserved.
 */

import type { CropBox } from "./types.js"

/** Max mean brightness considered "shadow". Above this is treated as white. */
const MAX_SHADOW = 245
/** Pixel value below which a pixel is considered ink. Matches crop.ts. */
const INK_THRESHOLD = 200
/** Max fraction of dark pixels before a row/col is treated as content. */
const MAX_INK_DENSITY = 0.02
/** Hard cap on how much of each dimension can be trimmed per edge. */
const MAX_TRIM_FRACTION = 0.30
/**
 * Minimum consecutive WHITE rows/cols after a "strip" CONTENT band needed
 * to confirm that the band was a spine/binding rather than the actual content.
 * Operates at analysis resolution (~800px wide), so the gap shrinks ~4× from
 * raw scan resolution; 2 reliably distinguishes a real white gap from noise
 * while still recognizing thin binding gaps on cover scans.
 */
const MIN_WHITE_AFTER_STRIP = 2
/**
 * Maximum strip width (as a fraction of the scanned dimension). Spines on
 * cover scans tend to be a few percent of the page; cap at 12% so we never
 * trim a meaningful chunk of content.
 */
const MAX_STRIP_FRACTION = 0.12
/**
 * Additional distance (as fraction of the dimension) we may walk past the
 * strip looking for the post-gap content. Together with MAX_STRIP_FRACTION
 * this caps total strip-mode walk at ~27% of the dimension.
 */
const MAX_POST_STRIP_FRACTION = 0.15
/**
 * Minimum thickness (rows/cols) of the post-strip CONTENT region for the
 * trim to be accepted. A real spine/binding is followed by the actual page
 * — staff systems, photo regions, large title block — which is uniformly
 * dense across many rows. Header text on a sheet ([instrument label][gap]
 * [title][gap][credits][gap][music]) walks like a strip pattern but each
 * "content" run is itself only a few rows tall before another white gap.
 * We confirm the trim only when the content following the candidate gap
 * extends past this many rows without another WHITE break, which keeps
 * us from snapping past a multi-band header into the music staves.
 */
const MIN_POST_STRIP_CONTENT_RUN = 12
/**
 * Minimum contiguous run of SHADOW rows/cols required before the
 * shadow-snap topology ([shadow][content] or [white][shadow][white][content])
 * is trusted. A real page-on-stack shadow spans many rows and is reliably
 * darker than nearby white; a 2–5 row gradient at the very edge of a scan
 * is just sensor noise / off-white bleed and must not be treated as a stack
 * shadow, otherwise we snap past the actual margin to the first text band
 * (instrument label, title, etc.) and crop the page to its content edge.
 */
const MIN_SHADOW_RUN = 8
/**
 * Minimum peak ink density (across the strip rows/cols) required for a
 * candidate band to qualify as a spine/binding strip. Real binding strips
 * are heavy ink — a near-solid black band running along the page edge —
 * so individual rows/cols inside the strip have ink fractions approaching
 * 1.0. A sheet's instrument-label header ("Baritone 9: - 2", "Flute", etc.)
 * is sparse text whose densest row is well under 10% ink. Without this
 * floor, the strip walker can mistake a header band followed by a wide
 * white margin and a dense music body for the [STRIP][gap][CONTENT]
 * topology, snapping the top edge past the header into the staves.
 */
const MIN_STRIP_INK_DENSITY = 0.30
/**
 * Minimum *average* ink density (across all strip rows/cols) required for
 * a band to qualify as a spine. Real binding strips are uniformly black
 * along the entire strip — average ink approaches 1.0. A multi-band page
 * header (instrument label + bold title + subtitle + credits) has an
 * occasional bold row that clears MIN_STRIP_INK_DENSITY but oscillates
 * with sparse / blank rows, dragging the average below 0.20. Requiring
 * the strip to be densely inked on average rules out multi-band headers
 * even when one row of the bold title spikes past the peak threshold.
 */
const MIN_STRIP_AVG_INK_DENSITY = 0.40

/**
 * Trim shadow bands from the four outer edges of the crop. Edges with no
 * detectable shadow are returned at their original position.
 */
export function trimShadowEdges(
  gray: Uint8Array,
  width: number,
  height: number,
  crop: CropBox,
): CropBox {
  const cropRight = crop.left + crop.width
  const cropBottom = crop.top + crop.height

  const maxTrimX = Math.floor(crop.width * MAX_TRIM_FRACTION)
  const maxTrimY = Math.floor(crop.height * MAX_TRIM_FRACTION)
  const maxStripX = Math.floor(crop.width * MAX_STRIP_FRACTION)
  const maxStripY = Math.floor(crop.height * MAX_STRIP_FRACTION)
  const maxPostStripX = Math.floor(crop.width * MAX_POST_STRIP_FRACTION)
  const maxPostStripY = Math.floor(crop.height * MAX_POST_STRIP_FRACTION)

  const newLeft = scanColumnEdge(
    gray, width, crop.left, +1, maxTrimX, maxStripX, maxPostStripX, crop.top, cropBottom,
  )
  const newRightInclusive = scanColumnEdge(
    gray, width, cropRight - 1, -1, maxTrimX, maxStripX, maxPostStripX, crop.top, cropBottom,
  )
  const newTop = scanRowEdge(
    gray, width, crop.top, +1, maxTrimY, maxStripY, maxPostStripY, crop.left, cropRight,
  )
  const newBottomInclusive = scanRowEdge(
    gray, width, cropBottom - 1, -1, maxTrimY, maxStripY, maxPostStripY, crop.left, cropRight,
  )

  const finalLeft = Math.max(0, newLeft)
  const finalTop = Math.max(0, newTop)
  const finalRight = Math.min(width, newRightInclusive + 1)
  const finalBottom = Math.min(height, newBottomInclusive + 1)

  return {
    left: finalLeft,
    top: finalTop,
    width: Math.max(1, finalRight - finalLeft),
    height: Math.max(1, finalBottom - finalTop),
  }
}

type Cls = "white" | "shadow" | "content"

function classify(mean: number, inkDensity: number): Cls {
  if (inkDensity > MAX_INK_DENSITY) return "content"
  if (mean > MAX_SHADOW) return "white"
  return "shadow"
}

function scanColumnEdge(
  gray: Uint8Array,
  width: number,
  start: number,
  direction: 1 | -1,
  maxScan: number,
  maxStrip: number,
  maxPostStrip: number,
  yStart: number,
  yEnd: number,
): number {
  return walkEdge(maxScan, maxStrip, maxPostStrip, (i) => {
    const x = start + direction * i
    if (x < 0 || x >= width) return null
    const { mean, inkDensity } = columnStats(gray, width, x, yStart, yEnd)
    return { pos: x, cls: classify(mean, inkDensity), inkDensity }
  }) ?? start
}

function scanRowEdge(
  gray: Uint8Array,
  width: number,
  start: number,
  direction: 1 | -1,
  maxScan: number,
  maxStrip: number,
  maxPostStrip: number,
  xStart: number,
  xEnd: number,
): number {
  return walkEdge(maxScan, maxStrip, maxPostStrip, (i) => {
    const y = start + direction * i
    if (y < 0) return null
    const { mean, inkDensity } = rowStats(gray, width, y, xStart, xEnd)
    return { pos: y, cls: classify(mean, inkDensity), inkDensity }
  }) ?? start
}

/**
 * Walk inward up to `maxScan` steps. Returns the new inclusive edge
 * position (snapped to the first content row/col after seeing shadow,
 * or to the post-gap content when the first content was a thin strip),
 * or null when no trim should be applied.
 */
function walkEdge(
  maxScan: number,
  maxStrip: number,
  maxPostStrip: number,
  sample: (i: number) => { pos: number; cls: Cls; inkDensity: number } | null,
): number | null {
  let sawShadow = false
  let shadowRun = 0
  for (let i = 0; i < maxScan; i++) {
    const s = sample(i)
    if (s === null) break
    if (s.cls === "content") {
      // Look-ahead: if this CONTENT is a thin strip followed by a clear
      // white gap and more CONTENT, prefer the post-gap content. This
      // applies whether or not we already saw shadow — covers both the
      // pure-spine topology [white][STRIP][gap][CONTENT] and the
      // shadow-flanked spine [shadow][STRIP][gap][CONTENT].
      const stripStartIdx = i
      const post = walkStrip(stripStartIdx, maxStrip, maxPostStrip, sample)
      if (post !== null) return post
      // Not a strip. Original topology: snap if we saw a substantial
      // shadow band first, otherwise leave the padding alone.
      if (sawShadow) return s.pos
      return null
    }
    if (s.cls === "shadow") {
      shadowRun++
      if (shadowRun >= MIN_SHADOW_RUN) sawShadow = true
    } else {
      shadowRun = 0
    }
  }
  return null
}

/**
 * Look-ahead helper that handles the [STRIP][white][CONTENT] topology.
 * Starting at index `stripStartIdx` (where we just saw the first CONTENT),
 * continue stepping inward:
 *   - allow up to `maxStrip` consecutive CONTENT/SHADOW rows of strip,
 *   - require the strip's peak ink density to clear MIN_STRIP_INK_DENSITY
 *     so we don't mistake a sparse text header for a binding strip,
 *   - then require at least MIN_WHITE_AFTER_STRIP consecutive WHITE rows,
 *   - then if we see CONTENT, return its position.
 * If any condition fails inside the bounded window, return null.
 */
function walkStrip(
  stripStartIdx: number,
  maxStrip: number,
  maxPostStrip: number,
  sample: (i: number) => { pos: number; cls: Cls; inkDensity: number } | null,
): number | null {
  // Phase 1: consume the strip itself (CONTENT/SHADOW). Bounded by maxStrip;
  // if we exit without hitting a WHITE row/col, the band is too wide to be
  // a spine and we bail. Track peak ink density so we can reject sparse
  // text bands (page headers, instrument labels) that walk like a strip
  // but lack the heavy ink that real binding/spine artifacts carry.
  let i = stripStartIdx
  let stripWidth = 0
  let hitWhite = false
  let maxStripInk = 0
  let stripInkSum = 0
  while (stripWidth <= maxStrip) {
    const s = sample(i)
    if (s === null) return null
    if (s.cls === "white") {
      hitWhite = true
      break
    }
    if (s.inkDensity > maxStripInk) maxStripInk = s.inkDensity
    stripInkSum += s.inkDensity
    i++
    stripWidth++
  }
  if (!hitWhite) return null
  if (maxStripInk < MIN_STRIP_INK_DENSITY) return null
  if (stripWidth === 0) return null
  if (stripInkSum / stripWidth < MIN_STRIP_AVG_INK_DENSITY) return null

  // Phase 2: count consecutive WHITE rows/cols.
  let whiteRun = 0
  const phase2Limit = i + maxPostStrip
  while (i < phase2Limit) {
    const s = sample(i)
    if (s === null) return null
    if (s.cls !== "white") break
    whiteRun++
    i++
  }
  if (whiteRun < MIN_WHITE_AFTER_STRIP) return null

  // Phase 3: the very next non-white row/col must be CONTENT (otherwise
  // we've wandered into another shadow band that the caller's main loop
  // would have handled — bail).
  const next = sample(i)
  if (next === null) return null
  if (next.cls !== "content") return null

  // Phase 4: confirm the post-strip CONTENT is the actual page, not just
  // another text band in a multi-line header. Walk MIN_POST_STRIP_CONTENT_RUN
  // rows/cols past `next.pos` and bail if we hit WHITE — that signals the
  // candidate "content" was a single header line, not the page body.
  let confirmed = 0
  let j = i + 1
  while (confirmed < MIN_POST_STRIP_CONTENT_RUN) {
    const s = sample(j)
    if (s === null) break
    if (s.cls === "white") return null
    confirmed++
    j++
  }
  return next.pos
}

function columnStats(
  gray: Uint8Array,
  width: number,
  x: number,
  yStart: number,
  yEnd: number,
): { mean: number; inkDensity: number } {
  if (yEnd <= yStart) return { mean: 255, inkDensity: 0 }
  let sum = 0
  let inkCount = 0
  for (let y = yStart; y < yEnd; y++) {
    const v = gray[y * width + x]
    sum += v
    if (v < INK_THRESHOLD) inkCount++
  }
  const n = yEnd - yStart
  return { mean: sum / n, inkDensity: inkCount / n }
}

function rowStats(
  gray: Uint8Array,
  width: number,
  y: number,
  xStart: number,
  xEnd: number,
): { mean: number; inkDensity: number } {
  if (xEnd <= xStart) return { mean: 255, inkDensity: 0 }
  const offset = y * width
  let sum = 0
  let inkCount = 0
  for (let x = xStart; x < xEnd; x++) {
    const v = gray[offset + x]
    sum += v
    if (v < INK_THRESHOLD) inkCount++
  }
  const n = xEnd - xStart
  return { mean: sum / n, inkDensity: inkCount / n }
}
