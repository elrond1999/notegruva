/**
 * Which pixels of a page show music.
 *
 * Sheet music is licensed, so a page may only be shown to an AI model (a
 * coding agent included) with its staves covered. This finds what to cover.
 * It leans to covering too much: a hidden title costs a second look, a
 * visible staff breaks the licence.
 *
 * It is not `detectMusicRegions` (extract stage). That one tells OCR where
 * the music is and must not swallow header text, so it reads an upright page
 * only and returns full-width bands. This one has to find every staff, also
 * on a page that lies on its side, is tilted or is faint, and it keeps what
 * is printed beside a staff (a part name in the left margin).
 *
 * How, on a grayscale raster:
 * 1. Ink is a pixel clearly darker than the paper around it (`inkMap`).
 * 2. A line is a long, thin, nearly unbroken run of ink. Runs are read along
 *    rows tilted by up to 45° either way, and again on the transposed raster,
 *    so a line in any direction is found.
 * 3. A staff is three or more thin lines stacked about one staff space apart
 *    and at least eight spaces long. It is covered from its first to its last
 *    line, plus room for what hangs off it: three staff spaces, or as far as
 *    ink connected to it reaches.
 * 4. A long line with many strokes through it is taken for a one-line
 *    percussion staff and covered the same way. Any other long line (an
 *    underline, a table rule) is covered on its own, a few pixels wide.
 *
 * The search runs with three settings (`NORMAL`, `SENSITIVE`, `FAINT`): lines
 * that are surely lines, then fainter and more broken ones, then hairlines.
 *
 * Pure pixel code: no sharp, no I/O.
 */

/** How eager the search is. */
interface Tuning {
  /** Ink is darker than this share of the paper level around it. */
  inkLevel: number
  /** Paper pixels a line may skip and still be one line. */
  maxGap: number
  /** Share of a line's length that must be ink. */
  minFill: number
  /** Share of a line's ink that must be thin (not inside a blob). */
  minThin: number
  /** Shortest line, as a share of the raster's short side. */
  minLength: number
  /** Average each pixel with its neighbours along the row first. A faint line
   *  stays as dark as it was, while specks and the edges of letters fade, so
   *  a much lighter grey can count as ink. Only for nearly level lines: on a
   *  steep one the averaging runs across the line and smears it. */
  smooth?: boolean
}

/** Lines found with this are surely lines: text does not pass. */
const NORMAL: Tuning = { inkLevel: 0.85, maxGap: 1, minFill: 0.92, minThin: 0.5, minLength: 0.05 }

/** Finds faint and broken lines too. Small print can pass as a line here, so
 *  only stacked lines (staves) are taken from it, never a line on its own. */
const SENSITIVE: Tuning = { inkLevel: 0.93, maxGap: 3, minFill: 0.8, minThin: 0.4, minLength: 0.035 }

/** For hairlines: the pale grey staff lines of a full score printed small,
 *  which the two settings above read in pieces or not at all. */
const FAINT: Tuning = { inkLevel: 0.965, maxGap: 3, minFill: 0.8, minThin: 0.4, minLength: 0.05, smooth: true }

/** How far to each side the smoothing reaches, as a share of the short side
 *  (6 px at 1600). */
const SMOOTH_REACH = 0.004

/** Thickest stroke that still counts as a line, as a share of the short side
 *  (8 px at 1600). A staff line is 2 to 3 px on the fixture scans at that
 *  size; a bold title stroke is thicker. */
const MAX_LINE_THICKNESS = 0.005

/** A staff space is at most this share of the short side (35 px at 1600). On
 *  the fixture scans it is 11 to 13 px at that size; a small marching-band
 *  card that fills the whole scan would come to about 22 px. Table rows and
 *  lines of body text are further apart, so they are not staves. */
const MAX_STAFF_SPACE = 0.022
const MIN_STAFF_SPACE = 3

/** Staff space assumed for a one-line staff on a page with no other staff. */
const DEFAULT_STAFF_SPACE = 0.008

/** Lines up to this many staff spaces apart belong to one staff (one line of
 *  five may be missing). */
const STAFF_JOIN_SPACES = 2.4

/** A staff is at least this many staff spaces long. The upright strokes of a
 *  big title are stacked lines too (letter after letter), but only about two
 *  "spaces" long. */
const STAFF_MIN_LENGTH_SPACES = 8

/** A staff has five lines (a tablature six, a worn scan three or four). */
const STAFF_MIN_LINES = 3

/** A staff line is thin next to the space between two lines (an eighth to a
 *  quarter of it). Lines of small print stacked close are not: each is a band
 *  as tall as its letters, more than half of the distance to the next. */
const STAFF_MAX_LINE_SHARE = 0.45

/** A stack of this many lines or more, all the same distance apart, is a
 *  ruled table or lined paper: its rules are covered as lines and the text
 *  between them stays. The even spacing is what makes it a table. Two staves
 *  that a hairpin between them joined into one piece also have many lines,
 *  but with staff-sized and gap-sized distances mixed, and must be covered. */
const TABLE_MIN_LINES = 8
/** Share of the distances that are within a quarter of the typical one. */
const TABLE_MIN_EVEN_SHARE = 0.9

/** A line on its own is covered when it is this long (share of the short
 *  side): an underline, a table rule, a border. Shorter ones are left, since
 *  the upright stroke of a big letter is a short thin line too. */
const LOOSE_LINE_MIN_LENGTH = 0.15

/** Room covered above and below every staff, in staff spaces: notes on up to
 *  three ledger lines, stems, articulation. */
const STAFF_ALLOWANCE_SPACES = 3

/** How far ink connected to a staff is followed, in staff spaces. Past the
 *  allowance, the staff's cover grows to hold it. */
const STAFF_REACH_SPACES = 9

/** The cover grows in steps this tall, and each step is held this far to
 *  both sides of the ink that asked for it (staff spaces). */
const GROWTH_STEP_SPACES = 2
const GROWTH_WIDTH_SPACES = 6

/** Strokes through a lone line that make it a one-line staff (barlines,
 *  stems), and how long such a line is at least (share of the short side). */
const LONE_STAFF_MIN_CROSSINGS = 5
const LONE_STAFF_MIN_LENGTH = 0.2

/** Tilts read on the full raster: up to about 12°, in steps that keep a 1.5 px
 *  line unbroken for 100 px. */
const SMALL_SLOPES = slopeRange(0.21, 0.03, 0)
/** Steeper tilts, up to 45°. Read at half size on a big raster. */
const LARGE_SLOPES = slopeRange(1, 0.05, 0.18)

const ALL_SLOPES = [...SMALL_SLOPES, ...LARGE_SLOPES.filter((s) => Math.abs(s) > 0.21)]

/** A raster this big on its short side reads the steep tilts at half size. */
const HALF_SIZE_FROM = 1200

function slopeRange(max: number, step: number, from: number): number[] {
  const slopes: number[] = []
  for (let s = from; s <= max + 1e-9; s += step) {
    slopes.push(s)
    if (s > 0) slopes.push(-s)
  }
  return slopes
}

export interface StaffCover {
  /** 1 on every pixel of a staff's cover, 0 elsewhere. Row-major. */
  mask: Uint8Array
  /**
   * 1 on every pixel of a line covered on its own (an underline, a table
   * rule). Kept apart from `mask` on purpose: a check that searches the
   * covered page for leftover staves must still see these lines. With them
   * blanked, a staff that was missed would lose its lines and pass every
   * check, with its notes in plain view.
   */
  lines: Uint8Array
  /**
   * The part of `lines` that is surely not a staff line: a line with no other
   * line near it (a box frame, an underline), and the rules of a table. A
   * check may blank these, and has to: the pipeline's music detector takes a
   * framed block of text for music.
   */
  settled: Uint8Array
  /** Staves found (a staff counts once per direction it was found in). */
  staves: number
}

export interface StaffCoverOptions {
  /** Read fainter and more broken lines, and cover staves only. */
  sensitive?: boolean
}

/**
 * Ink map: 1 where a pixel is clearly darker than the paper around it.
 *
 * The paper level is taken per tile (its 85th percentile), so a grey scan or
 * a shadow across a photo of a page does not hide the lines in it. A tile
 * with no paper in it (inside a photo) gets a low level and reads as empty,
 * which is fine: there is no staff to find in it.
 */
export function inkMap(gray: Uint8Array, width: number, height: number, inkLevel: number): Uint8Array {
  const ink = new Uint8Array(width * height)
  const tile = Math.max(16, Math.round(Math.min(width, height) / 32))
  const hist = new Uint32Array(256)
  for (let ty = 0; ty < height; ty += tile) {
    const y1 = Math.min(height, ty + tile)
    for (let tx = 0; tx < width; tx += tile) {
      const x1 = Math.min(width, tx + tile)
      hist.fill(0)
      for (let y = ty; y < y1; y++) {
        for (let x = tx; x < x1; x++) hist[gray[y * width + x]]++
      }
      const brighter = Math.ceil((y1 - ty) * (x1 - tx) * 0.15)
      let paper = 255
      for (let seen = 0; paper > 0; paper--) {
        seen += hist[paper]
        if (seen >= brighter) break
      }
      const threshold = paper * inkLevel
      for (let y = ty; y < y1; y++) {
        for (let x = tx; x < x1; x++) {
          if (gray[y * width + x] < threshold) ink[y * width + x] = 1
        }
      }
    }
  }
  return ink
}

/** Average every pixel with its neighbours along the row (`reach` each side). */
function smoothRows(gray: Uint8Array, width: number, height: number, reach: number): Uint8Array {
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = y * width
    let sum = 0
    let count = 0
    for (let x = 0; x < Math.min(width, reach); x++) {
      sum += gray[row + x]
      count++
    }
    for (let x = 0; x < width; x++) {
      if (x + reach < width) {
        sum += gray[row + x + reach]
        count++
      }
      if (x - reach - 1 >= 0) {
        sum -= gray[row + x - reach - 1]
        count--
      }
      out[row + x] = Math.round(sum / count)
    }
  }
  return out
}

/** For every ink pixel, the length of the vertical ink run it is in. */
function verticalRuns(ink: Uint8Array, width: number, height: number): Uint16Array {
  const runs = new Uint16Array(width * height)
  for (let x = 0; x < width; x++) {
    let y = 0
    while (y < height) {
      if (ink[y * width + x] === 0) {
        y++
        continue
      }
      let end = y
      while (end + 1 < height && ink[(end + 1) * width + x] === 1) end++
      const length = Math.min(65535, end - y + 1)
      for (let i = y; i <= end; i++) runs[i * width + x] = length
      y = end + 1
    }
  }
  return runs
}

/** A line found along one tilted row: `y = row + offsets[x]` for x0..x1. */
interface LineRun {
  offsets: Int32Array
  row: number
  x0: number
  x1: number
}

interface Raster {
  ink: Uint8Array
  vrun: Uint16Array
  width: number
  height: number
  /** Coordinates of every thin ink pixel (`vrun <= maxThick`). */
  thinX: Int32Array
  thinY: Int32Array
}

/**
 * Read every row tilted by `slope` and mark the long thin runs of ink in
 * `line`. Each accepted run is also pushed to `runs`.
 */
function markLines(
  r: Raster,
  slope: number,
  tuning: Tuning,
  minLength: number,
  maxThick: number,
  line: Uint8Array,
  runs: LineRun[],
): void {
  const { ink, vrun, width, height } = r
  const offsets = new Int32Array(width)
  let lo = 0
  let hi = 0
  for (let x = 0; x < width; x++) {
    offsets[x] = Math.round(slope * x)
    lo = Math.min(lo, offsets[x])
    hi = Math.max(hi, offsets[x])
  }

  const accept = (row: number, x0: number, x1: number): void => {
    runs.push({ offsets, row, x0, x1 })
    for (let x = x0; x <= x1; x++) {
      const y = row + offsets[x]
      if (y < 0 || y >= height) continue
      const at = y * width + x
      line[at] = 1
      // A thin stroke is marked over its whole thickness. Inside a blob (a
      // note sitting on the line) only the row itself is.
      if (ink[at] === 0 || vrun[at] > maxThick * 2) continue
      for (let up = y - 1; up >= 0 && ink[up * width + x] === 1; up--) line[up * width + x] = 1
      for (let down = y + 1; down < height && ink[down * width + x] === 1; down++) line[down * width + x] = 1
    }
  }

  // A line needs at least this many thin ink pixels on its row. Counting them
  // per tilted row first is cheap, and leaves only a few rows to read in full.
  const need = Math.ceil(minLength * tuning.minFill * tuning.minThin)
  const thinPerRow = new Int32Array(height + hi - lo)
  for (let i = 0; i < r.thinX.length; i++) thinPerRow[r.thinY[i] - offsets[r.thinX[i]] + hi]++

  for (let row = -hi; row < height - lo; row++) {
    if (thinPerRow[row + hi] < need) continue
    let start = -1
    let last = -1
    let inkCount = 0
    let thinCount = 0
    const close = (): void => {
      const length = last - start + 1
      if (length >= minLength && inkCount >= length * tuning.minFill && thinCount >= inkCount * tuning.minThin) {
        accept(row, start, last)
      }
      start = -1
    }
    for (let x = 0; x < width; x++) {
      const y = row + offsets[x]
      const at = y * width + x
      if (y >= 0 && y < height && ink[at] === 1) {
        if (start < 0) {
          start = x
          inkCount = 0
          thinCount = 0
        }
        last = x
        inkCount++
        if (vrun[at] <= maxThick) thinCount++
      } else if (start >= 0 && x - last > tuning.maxGap) {
        close()
      }
    }
    if (start >= 0) close()
  }
}

/**
 * The staff space of the page: the most common distance between a line and
 * the next line below it. Null when too few lines are stacked that close.
 */
function staffSpace(line: Uint8Array, width: number, height: number, minLength: number): number | null {
  const maxSpace = Math.max(8, Math.round(Math.min(width, height) * MAX_STAFF_SPACE))
  const hist = new Uint32Array(maxSpace + 2)
  for (let x = 0; x < width; x += 2) {
    let previous = -1
    let y = 0
    while (y < height) {
      if (line[y * width + x] === 0) {
        y++
        continue
      }
      let end = y
      while (end + 1 < height && line[(end + 1) * width + x] === 1) end++
      const center = (y + end) / 2
      if (previous >= 0) {
        const gap = Math.round(center - previous)
        if (gap >= MIN_STAFF_SPACE && gap <= maxSpace) hist[gap]++
      }
      previous = center
      y = end + 1
    }
  }
  let best = 0
  let bestCount = 0
  for (let gap = MIN_STAFF_SPACE; gap <= maxSpace; gap++) {
    const count = hist[gap - 1] + hist[gap] + hist[gap + 1]
    if (count > bestCount) {
      best = gap
      bestCount = count
    }
  }
  // A staff of three lines as long as the shortest line gives this many
  // gaps over the sampled columns.
  if (bestCount < minLength) return null
  const weighted = (best - 1) * hist[best - 1] + best * hist[best] + (best + 1) * hist[best + 1]
  return weighted / bestCount
}

/**
 * The core of every staff: in each column, the stretch from the first to the
 * last line of three or more stacked lines, with the gaps along each row
 * filled.
 */
function staffCores(line: Uint8Array, width: number, height: number, space: number): Uint8Array {
  const core = new Uint8Array(width * height)
  const join = Math.round(space * STAFF_JOIN_SPACES)
  for (let x = 0; x < width; x++) {
    let groupTop = -1
    let groupBottom = -1
    let groupLines = 0
    const flush = (): void => {
      if (groupLines >= 3) {
        for (let y = groupTop; y <= groupBottom; y++) core[y * width + x] = 1
      }
      groupLines = 0
    }
    let y = 0
    while (y < height) {
      if (line[y * width + x] === 0) {
        y++
        continue
      }
      let end = y
      while (end + 1 < height && line[(end + 1) * width + x] === 1) end++
      if (groupLines > 0 && y - groupBottom > join) flush()
      if (groupLines === 0) groupTop = y
      groupBottom = end
      groupLines++
      y = end + 1
    }
    flush()
  }

  // Whatever lies between two pieces of staff on the same row is staff too:
  // a staff does not stop and start again. Where its lines were too pale to
  // read for a stretch, this is what keeps the notes there covered.
  for (let y = 0; y < height; y++) {
    let lastSet = -1
    for (let x = 0; x < width; x++) {
      if (core[y * width + x] === 0) continue
      if (lastSet >= 0 && x - lastSet > 1) {
        for (let i = lastSet + 1; i < x; i++) core[y * width + i] = 1
      }
      lastSet = x
    }
  }
  return core
}

/** One staff: its columns, and its top and bottom row in each. */
interface Staff {
  x0: number
  x1: number
  /** Indexed by `x - x0`. */
  top: Int32Array
  bottom: Int32Array
  /** Its own staff space: the page can hold staves of two sizes, and a ruled
   *  table sets a page-wide space that fits no staff. */
  space: number
}

/**
 * The staves: connected pieces of the core mask that are long enough and
 * have a staff's number of lines.
 */
function findStaves(
  core: Uint8Array,
  line: Uint8Array,
  width: number,
  height: number,
  minLength: number,
  space: number,
  tables: Uint8Array,
): Staff[] {
  const seen = new Uint8Array(width * height)
  const stack = new Int32Array(width * height)
  const colTop = new Int32Array(width)
  const colBottom = new Int32Array(width)
  const staves: Staff[] = []
  for (let start = 0; start < width * height; start++) {
    if (core[start] === 0 || seen[start] === 1) continue
    colTop.fill(height)
    colBottom.fill(-1)
    let x0 = width
    let x1 = -1
    let size = 0
    stack[size++] = start
    seen[start] = 1
    while (size > 0) {
      const at = stack[--size]
      const x = at % width
      const y = (at - x) / width
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      colTop[x] = Math.min(colTop[x], y)
      colBottom[x] = Math.max(colBottom[x], y)
      if (x > 0 && core[at - 1] === 1 && seen[at - 1] === 0) {
        seen[at - 1] = 1
        stack[size++] = at - 1
      }
      if (x < width - 1 && core[at + 1] === 1 && seen[at + 1] === 0) {
        seen[at + 1] = 1
        stack[size++] = at + 1
      }
      if (y > 0 && core[at - width] === 1 && seen[at - width] === 0) {
        seen[at - width] = 1
        stack[size++] = at - width
      }
      if (y < height - 1 && core[at + width] === 1 && seen[at + width] === 0) {
        seen[at + width] = 1
        stack[size++] = at + width
      }
    }
    if (x1 - x0 + 1 < minLength) continue

    // The typical column: how many lines it holds, how tall it is, and how
    // far apart its lines are.
    const counts: number[] = []
    const gaps: number[] = []
    const thicknesses: number[] = []
    for (let x = x0; x <= x1; x += 2) {
      let count = 0
      let lineStart = -1
      let previous = -1
      for (let y = colTop[x]; y <= colBottom[x] + 1; y++) {
        const on = y <= colBottom[x] && line[y * width + x] === 1
        if (on && lineStart < 0) lineStart = y
        if (!on && lineStart >= 0) {
          const center = (lineStart + y - 1) / 2
          if (previous >= 0) gaps.push(center - previous)
          thicknesses.push(y - lineStart)
          previous = center
          lineStart = -1
          count++
        }
      }
      counts.push(count)
    }
    counts.sort((p, q) => p - q)
    gaps.sort((p, q) => p - q)
    thicknesses.sort((p, q) => p - q)
    const typical = counts[counts.length >> 1]
    if (typical < STAFF_MIN_LINES || gaps.length === 0) continue
    const typicalGap = gaps[gaps.length >> 1]
    if (thicknesses[thicknesses.length >> 1] > typicalGap * STAFF_MAX_LINE_SHARE) continue
    if (typical >= TABLE_MIN_LINES) {
      const even = gaps.filter((g) => Math.abs(g - typicalGap) <= typicalGap * 0.25).length
      if (even >= gaps.length * TABLE_MIN_EVEN_SHARE) {
        for (let x = x0; x <= x1; x++) {
          for (let y = colTop[x]; y <= colBottom[x]; y++) tables[y * width + x] = 1
        }
        continue
      }
    }
    const ownSpace = Math.max(MIN_STAFF_SPACE, Math.min(space * 1.6, typicalGap))
    if (x1 - x0 + 1 < ownSpace * STAFF_MIN_LENGTH_SPACES) continue

    // The outline is widened by one staff space along the row, so a column
    // where the top line was read late does not leave a notch.
    const span = x1 - x0 + 1
    const reach = Math.max(1, Math.round(ownSpace))
    const top = new Int32Array(span)
    const bottom = new Int32Array(span)
    for (let i = 0; i < span; i++) {
      let t = height
      let b = -1
      for (let j = Math.max(0, i - reach); j <= Math.min(span - 1, i + reach); j++) {
        t = Math.min(t, colTop[x0 + j])
        b = Math.max(b, colBottom[x0 + j])
      }
      top[i] = t
      bottom[i] = b
    }
    staves.push({ x0, x1, top, bottom, space: ownSpace })
  }
  return staves
}

/**
 * Cover one staff: its core plus the allowance, grown to hold the ink that
 * is connected to it (a stem and its note far above the staff).
 *
 * The growth is local: the cover is taller only near the ink that needs it,
 * so a high note in bar 3 does not hide a credit line above bar 20. It is
 * also coarse (steps of `GROWTH_STEP_SPACES`, held for `GROWTH_WIDTH_SPACES`
 * to each side), so the edge of the cover does not trace the notes.
 */
function coverStaff(r: Raster, staff: Staff, visited: Int32Array, id: number, mask: Uint8Array): void {
  const { ink, width, height } = r
  const { space } = staff
  const allowance = Math.round(space * STAFF_ALLOWANCE_SPACES)
  const reach = Math.round(space * STAFF_REACH_SPACES)
  const pad = Math.max(2, Math.round(space))
  const xMin = Math.max(0, staff.x0 - pad)
  const xMax = Math.min(width - 1, staff.x1 + pad)
  const topAt = (x: number): number => staff.top[Math.min(staff.x1, Math.max(staff.x0, x)) - staff.x0]
  const bottomAt = (x: number): number => staff.bottom[Math.min(staff.x1, Math.max(staff.x0, x)) - staff.x0]

  const stack: number[] = []
  for (let x = staff.x0; x <= staff.x1; x++) {
    const from = Math.max(0, topAt(x) - allowance)
    const to = Math.min(height - 1, bottomAt(x) + allowance)
    for (let y = from; y <= to; y++) {
      const at = y * width + x
      if (ink[at] === 1) {
        visited[at] = id
        stack.push(at)
      }
    }
  }
  // How far the connected ink reaches above and below the staff, per column.
  const span = xMax - xMin + 1
  const up = new Int32Array(span)
  const down = new Int32Array(span)
  while (stack.length > 0) {
    const at = stack.pop() as number
    const x = at % width
    const y = (at - x) / width
    up[x - xMin] = Math.max(up[x - xMin], topAt(x) - y)
    down[x - xMin] = Math.max(down[x - xMin], y - bottomAt(x))
    // Two pixels out, so a stem that a scan broke by one pixel is still followed.
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx
        const ny = y + dy
        if (nx < xMin || nx > xMax || ny < 0 || ny >= height) continue
        if (ny < topAt(nx) - reach || ny > bottomAt(nx) + reach) continue
        const next = ny * width + nx
        if (ink[next] === 0 || visited[next] === id) continue
        visited[next] = id
        stack.push(next)
      }
    }
  }

  const step = Math.max(2, Math.round(space * GROWTH_STEP_SPACES))
  const hold = Math.round(space * GROWTH_WIDTH_SPACES)
  // Half a staff space past the furthest ink, so no outline is left, then
  // rounded up to a whole step.
  const margin = Math.max(2, Math.round(space / 2))
  const grown = (far: number): number =>
    far <= allowance ? allowance : Math.min(reach, allowance + Math.ceil((far + margin - allowance) / step) * step)
  for (let i = 0; i < span; i++) {
    let farUp = 0
    let farDown = 0
    for (let j = Math.max(0, i - hold); j <= Math.min(span - 1, i + hold); j++) {
      farUp = Math.max(farUp, up[j])
      farDown = Math.max(farDown, down[j])
    }
    const x = xMin + i
    const from = Math.max(0, topAt(x) - grown(farUp))
    const to = Math.min(height - 1, bottomAt(x) + grown(farDown))
    for (let y = from; y <= to; y++) mask[y * width + x] = 1
  }
}

/**
 * Strokes that go through a line, the way stems and barlines go through a
 * one-line staff: columns where the ink is much taller than the line, but no
 * taller than a stem. The rules of a table cross each other too, but a rule
 * is far longer than a stem, so a table grid counts nothing here.
 */
function crossings(r: Raster, run: LineRun, maxThick: number, space: number): number {
  const tallest = Math.round(space * 8)
  let count = 0
  let lastCrossing = -10
  for (let x = run.x0; x <= run.x1; x++) {
    const y = run.row + run.offsets[x]
    if (y < 0 || y >= r.height) continue
    const tall = r.vrun[y * r.width + x]
    if (tall < maxThick * 2 + 2 || tall > tallest) continue
    if (x - lastCrossing > 3) count++
    lastCrossing = x
  }
  return count
}

/** One search over a raster for lines that run left to right. */
function coverPass(
  gray: Uint8Array,
  width: number,
  height: number,
  slopes: readonly number[],
  tuning: Tuning,
  stavesOnly: boolean,
): StaffCover {
  const mask = new Uint8Array(width * height)
  const lines = new Uint8Array(width * height)
  const settled = new Uint8Array(width * height)
  const minSide = Math.min(width, height)
  const source = tuning.smooth
    ? smoothRows(gray, width, height, Math.max(2, Math.round(minSide * SMOOTH_REACH)))
    : gray
  const ink = inkMap(source, width, height, tuning.inkLevel)
  const vrun = verticalRuns(ink, width, height)
  const minLength = Math.max(24, Math.round(minSide * tuning.minLength))
  const maxThick = Math.max(3, Math.round(minSide * MAX_LINE_THICKNESS))
  const thin: number[] = []
  for (let at = 0; at < ink.length; at++) if (ink[at] === 1 && vrun[at] <= maxThick) thin.push(at)
  const r: Raster = {
    ink,
    vrun,
    width,
    height,
    thinX: Int32Array.from(thin, (at) => at % width),
    thinY: Int32Array.from(thin, (at) => Math.floor(at / width)),
  }

  const line = new Uint8Array(width * height)
  const runs: LineRun[] = []
  for (const slope of slopes) markLines(r, slope, tuning, minLength, maxThick, line, runs)
  if (runs.length === 0) return { mask, lines, settled, staves: 0 }

  const space = staffSpace(line, width, height, minLength)
  let staves = 0
  const tables = new Uint8Array(width * height)
  if (space !== null) {
    const found = findStaves(staffCores(line, width, height, space), line, width, height, minLength, space, tables)
    const visited = new Int32Array(width * height)
    found.forEach((staff, i) => coverStaff(r, staff, visited, i + 1, mask))
    staves = found.length
  }
  if (stavesOnly) return { mask, lines, settled, staves }

  // A long lone line with many strokes through it: a one-line staff, covered
  // like any other staff.
  const loneSpace = space ?? Math.max(MIN_STAFF_SPACE + 1, Math.round(minSide * DEFAULT_STAFF_SPACE))
  const visited = new Int32Array(width * height)
  for (const run of runs) {
    if (run.x1 - run.x0 + 1 < minSide * LONE_STAFF_MIN_LENGTH) continue
    const mid = (run.x0 + run.x1) >> 1
    const midY = Math.min(height - 1, Math.max(0, run.row + run.offsets[mid]))
    if (mask[midY * width + mid] === 1) continue
    if (crossings(r, run, maxThick, loneSpace) < LONE_STAFF_MIN_CROSSINGS) continue
    staves++
    const rows = Int32Array.from({ length: run.x1 - run.x0 + 1 }, (_, i) =>
      Math.min(height - 1, Math.max(0, run.row + run.offsets[run.x0 + i])),
    )
    coverStaff(r, { x0: run.x0, x1: run.x1, top: rows, bottom: rows, space: loneSpace }, visited, staves, mask)
  }

  // Every other long line is covered on its own. It is settled (surely not a
  // staff line) when it is a table rule, or when no other line runs near it.
  const half = Math.max(2, Math.ceil(maxThick / 2))
  const near = Math.round(loneSpace * STAFF_JOIN_SPACES)
  for (const run of runs) {
    if (run.x1 - run.x0 + 1 < minSide * LOOSE_LINE_MIN_LENGTH) continue
    let sampled = 0
    let withNeighbour = 0
    let inTable = 0
    for (let x = run.x0; x <= run.x1; x += 4) {
      const y = run.row + run.offsets[x]
      if (y < 0 || y >= height) continue
      sampled++
      if (tables[y * width + x] === 1) inTable++
      let neighbour = false
      for (let d = maxThick + 2; d <= near && !neighbour; d++) {
        neighbour = (y - d >= 0 && line[(y - d) * width + x] === 1) || (y + d < height && line[(y + d) * width + x] === 1)
      }
      if (neighbour) withNeighbour++
    }
    const isSettled = inTable * 2 > sampled || withNeighbour * 5 < sampled
    for (let x = run.x0; x <= run.x1; x++) {
      const y = run.row + run.offsets[x]
      for (let yy = Math.max(0, y - half); yy <= Math.min(height - 1, y + half); yy++) {
        lines[yy * width + x] = 1
        if (isSettled) settled[yy * width + x] = 1
      }
    }
  }
  return { mask, lines, settled, staves }
}

/** Swap rows and columns: a page lying on its side reads as upright. */
export function transpose(data: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) out[x * height + y] = data[y * width + x]
  }
  return out
}

/** Half-size copy that keeps the darkest pixel of every 2x2 block, so a thin
 *  line stays dark. */
function halve(gray: Uint8Array, width: number, height: number): { data: Uint8Array; width: number; height: number } {
  const w = width >> 1
  const h = height >> 1
  const data = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = y * 2 * width + x * 2
      data[y * w + x] = Math.min(gray[at], gray[at + 1], gray[at + width], gray[at + width + 1])
    }
  }
  return { data, width: w, height: h }
}

/** Lines running left to right at any tilt up to 45°. */
function coverDirection(
  gray: Uint8Array,
  width: number,
  height: number,
  tuning: Tuning,
  stavesOnly: boolean,
): StaffCover {
  // A small raster reads every tilt in one go. A big one reads the steep
  // tilts at half size, which is four times less work.
  const big = Math.min(width, height) >= HALF_SIZE_FROM
  const flat = coverPass(gray, width, height, big ? SMALL_SLOPES : ALL_SLOPES, tuning, stavesOnly)
  if (stavesOnly) {
    const faint = coverPass(gray, width, height, SMALL_SLOPES, FAINT, true)
    for (let i = 0; i < flat.mask.length; i++) flat.mask[i] |= faint.mask[i]
    flat.staves += faint.staves
  }
  if (!big) return flat
  const half = halve(gray, width, height)
  const steep = coverPass(half.data, half.width, half.height, LARGE_SLOPES, tuning, stavesOnly)
  for (let y = 0; y < half.height * 2; y++) {
    for (let x = 0; x < half.width * 2; x++) {
      const from = (y >> 1) * half.width + (x >> 1)
      if (steep.mask[from] === 1) flat.mask[y * width + x] = 1
      if (steep.lines[from] === 1) flat.lines[y * width + x] = 1
      if (steep.settled[from] === 1) flat.settled[y * width + x] = 1
    }
  }
  return { ...flat, staves: flat.staves + steep.staves }
}

/**
 * Find what must be hidden on a page before it is shown to an AI model.
 *
 * Without `sensitive`: every staff (`mask`) and every other long line
 * (`lines`). With `sensitive`: staves only, read from fainter and more broken
 * lines. A caller that covers a page uses both (see `maskSheetImage`).
 */
export function findStaffCover(
  gray: Uint8Array,
  width: number,
  height: number,
  options: StaffCoverOptions = {},
): StaffCover {
  const tuning = options.sensitive ? SENSITIVE : NORMAL
  const stavesOnly = options.sensitive === true
  const across = coverDirection(gray, width, height, tuning, stavesOnly)
  const down = coverDirection(transpose(gray, width, height), height, width, tuning, stavesOnly)
  const { mask, lines, settled } = across
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (down.mask[x * height + y] === 1) mask[y * width + x] = 1
      if (down.lines[x * height + y] === 1) lines[y * width + x] = 1
      if (down.settled[x * height + y] === 1) settled[y * width + x] = 1
    }
  }
  return { mask, lines, settled, staves: across.staves + down.staves }
}
