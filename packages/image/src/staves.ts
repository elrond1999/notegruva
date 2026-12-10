/**
 * Where the staves of a part page are, and how long they are.
 *
 * Moved here from the director-score spike (2026-12-10) when matching by
 * music needed one number from it: the staff width. Pages of one print have
 * staves of the same length, as a share of the page, so two pages whose
 * staff widths differ are not pages of one part print. See docs/spec,
 * *Batch ingestion* → *Matching by music*.
 *
 * It is not `staffMask` (core, `mask`): that one covers every pixel that may
 * show music, on any page in any direction, and leans to covering too much.
 * This one measures an upright, cleaned page and leaves a staff out when it
 * is not sure.
 *
 * How, on a grayscale raster `STAFF_ANALYSIS_WIDTH` wide:
 * 1. A staff line is a sharp peak in the ink count per row, read over the
 *    middle 40% of the width (over the full width a slight skew smears it).
 * 2. A staff is five such rows one line distance apart, the distance being
 *    the most common gap on the page. Four rows count too, with the missing
 *    outer line filled in (a faded or short staff).
 * 3. A scan is never straight, so each staff gets a `shift` per column: how
 *    far it sits from its reference rows there.
 * 4. Its extent is the run of columns where four of the five lines have ink.
 *    A gap of more than 2.5 line distances ends a segment, so a coda printed
 *    on the same row is a staff of its own.
 *
 * Pure pixel code: no sharp, no I/O (`measureStaffWidth` is the one function
 * that decodes an image, through `ImageOps`).
 */
import { getImageOps, type ImageOps, type RawImage } from "./ops.js"

/** The detector's thresholds are in pixels of a page this wide. */
export const STAFF_ANALYSIS_WIDTH = 2000

/** A pixel darker than this is ink. */
const INK = 170

export interface Staff {
  /** Rows of the top and the bottom staff line at the staff's middle column. */
  top: number
  bottom: number
  /** Distance between two neighbouring staff lines. */
  pitch: number
  /** First and last column of the staff lines. */
  left: number
  right: number
  /** The five reference rows. The staff's line `k` sits at `lines[k] + shift[x]` in column `x`. */
  lines: number[]
  shift: Float32Array
}

/** A row outside the raster has no ink (the read is `undefined`). */
function ink(g: RawImage, x: number, y: number): boolean {
  return g.data[y * g.width + x] < INK
}

/** Rows that are staff lines: peaks of the row ink profile. */
function findStaffLines(g: RawImage): number[] {
  const x0 = Math.round(g.width * 0.3)
  const x1 = Math.round(g.width * 0.7)
  const profile = new Float64Array(g.height)
  for (let y = 0; y < g.height; y++) {
    let n = 0
    for (let x = x0; x < x1; x++) if (ink(g, x, y)) n++
    profile[y] = n
  }
  // A slightly skewed line spreads over two or three rows: smooth over three.
  const smooth = new Float64Array(g.height)
  for (let y = 1; y < g.height - 1; y++) smooth[y] = profile[y - 1] + profile[y] + profile[y + 1]
  const centers: number[] = []
  for (let y = 4; y < g.height - 4; y++) {
    const v = smooth[y]
    if (v < (x1 - x0) * 0.5) continue
    if (v < smooth[y - 1] || v < smooth[y + 1] || v < smooth[y - 2] || v < smooth[y + 2]) continue
    if (v === smooth[y - 1]) continue
    // A line is a sharp peak. A dense band of notes is not.
    if (smooth[y - 4] > v * 0.6 && smooth[y + 4] > v * 0.6) continue
    centers.push(y)
  }
  return centers
}

function groupStaves(lines: number[], strength: (y: number) => number): number[][] {
  // The staff-line distance: the most common gap between neighbouring lines.
  const gaps = new Map<number, number>()
  for (let i = 1; i < lines.length; i++) {
    const gap = Math.round(lines[i] - lines[i - 1])
    if (gap >= 8 && gap <= 40) gaps.set(gap, (gaps.get(gap) ?? 0) + 1)
  }
  let pitch = 0
  let best = 0
  for (const [gap, n] of gaps) {
    const score = n + (gaps.get(gap - 1) ?? 0) + (gaps.get(gap + 1) ?? 0)
    if (score > best) {
      best = score
      pitch = gap
    }
  }
  if (pitch === 0) return []
  const near = (y: number): number | undefined => lines.find((l) => Math.abs(l - y) <= 2.5)
  // Every chain of evenly spaced lines is a candidate. Keep the strongest
  // ones that do not overlap: a row of text just above a staff can start a
  // chain too.
  const candidates: Array<{ lines: number[]; score: number }> = []
  for (const y of lines) {
    const found = [y]
    for (let k = 1; k < 5; k++) {
      const next = near(found[k - 1] + pitch)
      if (next === undefined) break
      found.push(next)
    }
    const score = found.reduce((sum, l) => sum + strength(l), 0)
    if (found.length === 5) {
      candidates.push({ lines: found, score })
    } else if (found.length === 4) {
      // A faded or short staff: fill in the missing outer line.
      const up = [found[0] - pitch, ...found]
      const down = [...found, found[3] + pitch]
      candidates.push({ lines: strength(up[0]) >= strength(down[4]) ? up : down, score: score * 0.9 })
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  const kept: number[][] = []
  for (const c of candidates) {
    const overlaps = kept.some((o) => c.lines[0] <= o[4] + pitch && c.lines[4] >= o[0] - pitch)
    if (!overlaps) kept.push(c.lines)
  }
  return kept.sort((a, b) => a[0] - b[0])
}

function rowInk(g: RawImage, y: number): number {
  if (y < 1 || y >= g.height - 1) return 0
  let n = 0
  for (let x = 0; x < g.width; x++) if (ink(g, x, y - 1) || ink(g, x, y) || ink(g, x, y + 1)) n++
  return n
}

/** How far the staff sits from its reference rows, per column. */
function trackShift(g: RawImage, lines: number[], pitch: number): Float32Array {
  const step = 32
  const half = 48
  const maxDy = Math.max(4, Math.round(pitch * 0.45))
  const blocks: Array<number | null> = []
  for (let center = 0; center < g.width; center += step) {
    const from = Math.max(0, center - half)
    const to = Math.min(g.width, center + half)
    let best = -1
    let bestDy = 0
    for (let dy = -maxDy; dy <= maxDy; dy++) {
      let n = 0
      for (let x = from; x < to; x++) {
        for (const l of lines) {
          const y = Math.round(l + dy)
          if (y >= 0 && y < g.height && ink(g, x, y)) n++
        }
      }
      if (n > best) {
        best = n
        bestDy = dy
      }
    }
    blocks.push(best >= (to - from) * 5 * 0.6 ? bestDy : null)
  }
  // A block with no staff takes the nearest known block's value.
  const filled = blocks.map((v, i) => {
    if (v !== null) return v
    for (let d = 1; d < blocks.length; d++) {
      const l = blocks[i - d]
      const r = blocks[i + d]
      if (l !== undefined && l !== null) return l
      if (r !== undefined && r !== null) return r
    }
    return 0
  })
  // Median of five, to drop a block that a beam pulled off.
  const median = filled.map((_, i) => {
    const window = filled.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b)
    return window[Math.floor(window.length / 2)]
  })
  const shift = new Float32Array(g.width)
  for (let x = 0; x < g.width; x++) {
    const f = x / step
    const i = Math.min(median.length - 1, Math.floor(f))
    const j = Math.min(median.length - 1, i + 1)
    shift[x] = median[i] + (median[j] - median[i]) * (f - i)
  }
  return shift
}

/** Row of staff line `k` in column `x`. */
export function staffLineRow(staff: Pick<Staff, "lines" | "shift">, k: number, x: number): number {
  return Math.round(staff.lines[k] + staff.shift[Math.max(0, Math.min(staff.shift.length - 1, x))])
}

/** How many of the five staff lines have ink in column `x`. */
function linesAt(g: RawImage, x: number, staff: Pick<Staff, "lines" | "shift">): number {
  let n = 0
  for (let k = 0; k < 5; k++) {
    const y = staffLineRow(staff, k, x)
    if (ink(g, x, y) || ink(g, x, y - 1) || ink(g, x, y + 1)) n++
  }
  return n
}

/**
 * The staves of an upright page, top to bottom. `g` must be
 * `STAFF_ANALYSIS_WIDTH` wide for the thresholds to hold; any other width
 * still runs, and finds less.
 */
export function detectStaves(g: RawImage): Staff[] {
  const staves: Staff[] = []
  for (const lines of groupStaves(findStaffLines(g), (y) => rowInk(g, Math.round(y)))) {
    const pitch = (lines[4] - lines[0]) / 4
    const geometry = { lines, shift: trackShift(g, lines, pitch) }
    const on = new Uint8Array(g.width)
    for (let x = 0; x < g.width; x++) on[x] = linesAt(g, x, geometry) >= 4 ? 1 : 0
    let start = -1
    let gap = 0
    for (let x = 0; x <= g.width; x++) {
      if (x < g.width && on[x]) {
        if (start < 0) start = x
        gap = 0
      } else if (start >= 0) {
        gap++
        if (gap > pitch * 2.5 || x === g.width) {
          const end = x - gap
          if (end - start > pitch * 12) {
            const middle = Math.round((start + end) / 2)
            staves.push({
              top: staffLineRow(geometry, 0, middle),
              bottom: staffLineRow(geometry, 4, middle),
              pitch,
              left: start,
              right: end,
              ...geometry,
            })
          }
          start = -1
          gap = 0
        }
      }
    }
  }
  return staves
}

/**
 * The staff width of a page: the median length of its staves as a share of
 * the page width, or null when it has none. With an even number of staves
 * the upper of the two middle ones, as the study that set the 1% level did.
 */
export function staffWidth(staves: Staff[], pageWidth: number): number | null {
  if (staves.length === 0 || !(pageWidth > 0)) return null
  const lengths = staves.map((s) => s.right - s.left).sort((a, b) => a - b)
  return lengths[Math.floor(lengths.length / 2)] / pageWidth
}

/** `staffWidth` of an encoded page image (the cleaned page). About 0.14 s. */
export async function measureStaffWidth(image: Buffer, ops: ImageOps = getImageOps()): Promise<number | null> {
  const { width, height } = await ops.metadata(image)
  if (!(width > 0) || !(height > 0)) return null
  const rows = Math.round(height * (STAFF_ANALYSIS_WIDTH / width))
  const gray = await ops.grayscaleRaw(image, STAFF_ANALYSIS_WIDTH, rows)
  return staffWidth(detectStaves(gray), gray.width)
}
