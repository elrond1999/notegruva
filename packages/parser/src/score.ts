import type { LineGeometry } from "./instruments.js"

/**
 * What a page with many instrument names shows them as: a full score (one
 * staff per instrument, the name at the start of its staff) or an
 * instrument list (the parts a set holds, one per line).
 *
 * Both name every instrument of the arrangement, so the parser's count of
 * names cannot tell them apart. Their layout can. See docs/spec.md,
 * *Score pages and instrument lists*.
 */
export interface ScoreLayout {
  /** The page prints an instrument list: an "Instrumentation" heading, or
   *  three or more lines that open with a copy count ("4 - Bb Trumpet 1"). */
  instrumentList: boolean
  /** The instrument names stand as staff labels: three or more down the left
   *  margin, a staff apart. */
  staffLabels: boolean
  /** A line of its own near the top says "Score", "Full Score",
   *  "Conductor Score" or "Partitur", the way a score's first page does. */
  scoreHeading: boolean
  /** The staves are numbered parts of a flex arrangement: "1 in C" to "5 in
   *  C" (then "1." to "5."), or "PART 1" to "PART 5", down the left margin. */
  partStaves: boolean
  /** The page is the info sheet of a flex series: it describes the series and
   *  charts which instruments may play each numbered part. */
  seriesSheet: boolean
  /** How many numbered parts a flex score's staves or a series' info sheet
   *  name. */
  partCount?: number
}

export const NO_SCORE_LAYOUT: ScoreLayout = {
  instrumentList: false,
  staffLabels: false,
  scoreHeading: false,
  partStaves: false,
  seriesSheet: false,
}

/** Headings publishers print over an instrument list. In prod on 2026-11-17
 *  all 12 lists carried one ("INSTRUMENTATION", "Instrumentation List"). */
const LIST_HEADING = /\b(instrumentation|instrumentering|besetning|bezetting)\b/i

/** A list line that opens with how many copies the set holds: "4 - Bb
 *  Trumpet 1", "4-1st Bb Clarinet", "8. Flute". */
const COPY_COUNT_LINE = /^\d{1,2}\s*[-–.]\s*\p{L}/u

/** A list line with dotted leaders up to its copy count: "Conductor ......1". */
const LEADER_LINE = /\p{L}.*[.·…]{4,}\s*\d{1,2}\s*$/u

const MIN_LIST_COUNT_LINES = 3

/** The score's own heading, as the whole line. A list prints the same words
 *  inside a line ("1 - Full Score"), so a list never matches. */
const SCORE_HEADING = /^(full\s+|conductor'?s?\s+|condensed\s+)?(score|partitur)$/i

/** The top share of the page a score heading sits in. */
const SCORE_HEADING_BAND = 0.15

/** The left margin, as a share of the page width, a staff label starts in. */
const LEFT_MARGIN = 0.22

/** A staff label ends before its staff starts, so within this share of the
 *  page width. A line of prose that names an instrument runs across the page. */
const LABEL_END = 0.35

/** A label more than this many times the median label height is no label:
 *  OCR glued a column of labels into one tall box. */
const LABEL_HEIGHT_OUTLIER = 2.5

/** A label's left edge is estimated from its text, as a share of the line
 *  height per character (see `CHAR_WIDTH_PER_HEIGHT` in instruments.ts). */
const CHAR_WIDTH_PER_HEIGHT = 0.4

/** Two labels closer than this many line heights are one line OCR read twice
 *  (the second, downscaled pass returns some lines again). */
const SAME_LINE_HEIGHTS = 0.6

/** Staff labels are at least this many line heights apart (the median gap).
 *  Measured in prod on 2026-11-17: score pages 2.2 to 15, the first column
 *  of an instrument list 0.3 to 1.3. */
const STAFF_GAP_HEIGHTS = 1.8

const MIN_STAFF_LABELS = 3

/** A flex score's staff labels: "3 in C", "PART 3", and on its later pages
 *  "3." alone (OCR may read a sign of the music after it, never a word: "1.
 *  Vignett" is a movement). OCR reads "1 in C" as "l inC". */
const PART_STAFF_LABELS = [
  /^\W*([1-9lI])\s*in\s*[A-G](?:b|♭|h)?(?![\p{L}♭])/u,
  /^\W*part\s*([1-9])(?!\d)/iu,
  /^([1-9])\.(?!.*\p{L}{3})/u,
]

/** A flex score has at least this many numbered parts, 1, 2, 3 and 4 in
 *  order. On 2026-11-24 this hit 81 of 6186 stored pages, all of them pages
 *  of a flex score or an instrument list; three in a row also hit lists of
 *  movements. */
const MIN_PART_STAVES = 4

/** A part number in the chart of a flex series' info sheet ("Part 3"), also
 *  with OCR text in front of it. "Part 3 in F" is a part page's own label. */
const CHART_PART = /(?:^|\s)part\s*([1-9])[a-c]?\b(?!\s*in\b)/giu

/** A line that names a flex series: "Flex 7 - Septet Series", "der Flex 4
 *  Serie", "Flex7-Serie". */
export const FLEX_SERIES_LINE = /\bflex.*\bserien?s?\b/iu

/** A copy count in a list that groups its lines by part ("8 - Flute" under
 *  "Part 1"): those lines are sheets the set holds. */
const CHART_COPY_COUNT = /^\d{1,2}\s*[-–]\s*\p{L}/u

/** Part numbers of one score start within this many line heights. */
const PART_STAFF_COLUMN_HEIGHTS = 3

/**
 * Read the layout of a page's instrument names.
 *
 * `lines` are the page's OCR lines (all of them, before any spatial filter),
 * `matched` the indices of the lines `matchInstruments` read a name on, and
 * `geometry` / `yPositions` (share of the page height) parallel to `lines`.
 * Without line positions only the text tests run.
 */
export function readScoreLayout(
  lines: readonly string[],
  matched: ReadonlySet<number>,
  geometry?: LineGeometry,
  yPositions?: ReadonlyArray<number | undefined>,
): ScoreLayout {
  const trimmed = lines.map((l) => l.trim())
  // Only lines that name an instrument: a score prints "1." or "2 -" in its
  // music too (a bar count, a first ending).
  const countLines = trimmed.filter(
    (l, i) => matched.has(i) && (COPY_COUNT_LINE.test(l) || LEADER_LINE.test(l)),
  ).length
  const instrumentList = trimmed.some((l) => LIST_HEADING.test(l)) || countLines >= MIN_LIST_COUNT_LINES
  const scoreHeading = trimmed.some((l, i) => {
    const y = yPositions?.[i]
    return y !== undefined && y < SCORE_HEADING_BAND && SCORE_HEADING.test(l)
  })
  const seriesSheet = isSeriesSheet(trimmed)
  const staves = partStaffCount(trimmed, geometry)
  // The chart of a sheet goes on to "Part 8", the percussion, so the number
  // in the series' name is what counts ("Flex-7").
  const partCount = seriesSheet ? seriesPartCount(trimmed) : staves || undefined
  return {
    instrumentList,
    staffLabels: hasStaffLabels(trimmed, matched, geometry),
    scoreHeading,
    partStaves: staves > 0,
    seriesSheet,
    ...(partCount ? { partCount } : {}),
  }
}

/**
 * Whether the page is the info sheet of a flex series. Told by its text alone:
 * the chart's part numbers and names can stand down the left margin like a
 * score's staff labels, so the other flags say nothing here. A flex score has
 * no "Instrumentation" heading, and a real list grouped by part (Hal Leonard
 * Flex-Band) counts copies.
 */
function isSeriesSheet(lines: readonly string[]): boolean {
  if (!lines.some((l) => LIST_HEADING.test(l)) || !lines.some((l) => FLEX_SERIES_LINE.test(l))) return false
  if (lines.filter((l) => CHART_COPY_COUNT.test(l)).length >= MIN_LIST_COUNT_LINES) return false
  const parts = new Set(lines.flatMap((l) => [...l.matchAll(CHART_PART)].map((m) => Number(m[1]))))
  return Array.from({ length: MIN_PART_STAVES }, (_, i) => i + 1).every((n) => parts.has(n))
}

/** "Flex-7" and "Flex 4 Serie" name the number of parts. */
function seriesPartCount(lines: readonly string[]): number | undefined {
  for (const line of lines) {
    const count = /\bflex[\s-]*([2-9])(?!\d)/iu.exec(line)?.[1]
    if (count) return Number(count)
  }
  return undefined
}

interface LabelBox {
  left: number
  right: number
  y: number
  h: number
}

/** Where each line stands, and how wide the page's text is. Undefined when
 *  the lines have no positions. */
function lineBoxes(
  lines: readonly string[],
  geometry: LineGeometry | undefined,
): { boxes: Array<LabelBox | undefined>; width: number } | undefined {
  if (!geometry) return undefined
  const box = (i: number): LabelBox | undefined => {
    const x = geometry.centerX[i]
    const y = geometry.centerY[i]
    const h = geometry.heights[i]
    if (x === undefined || y === undefined || !h) return undefined
    const half = (lines[i].length * h * CHAR_WIDTH_PER_HEIGHT) / 2
    return { left: x - half, right: x + half, y, h }
  }
  const boxes = lines.map((_, i) => box(i))
  const width = Math.max(0, ...boxes.map((b) => b?.right ?? 0))
  return width > 0 ? { boxes, width } : undefined
}

/** The instrument names in the left margin (where a staff label stands), or
 *  undefined when the lines have no positions. */
function marginNames(
  lines: readonly string[],
  matched: ReadonlySet<number>,
  geometry: LineGeometry | undefined,
): LabelBox[] | undefined {
  const placed = lineBoxes(lines, geometry)
  if (!placed) return undefined
  const { boxes, width } = placed
  return [...matched]
    .map((i) => boxes[i])
    .filter((b): b is LabelBox => b !== undefined && b.left < LEFT_MARGIN * width && b.right < LABEL_END * width)
}

/**
 * Where a score page's staff labels end: the right edge of the rightmost
 * instrument name in the left margin, in page pixels. Undefined when fewer
 * than three names stand there, or the lines have no positions. What lies
 * right of it is the music; dedupe compares two scans of a score page by it
 * (docs/spec.md, *Dedupe*, two scans of a score page).
 *
 * `lines`, `matched` and `geometry` as for `readScoreLayout`.
 */
export function staffLabelEnd(
  lines: readonly string[],
  matched: ReadonlySet<number>,
  geometry: LineGeometry | undefined,
): number | undefined {
  const names = marginNames(lines, matched, geometry)
  if (!names || names.length < MIN_STAFF_LABELS) return undefined
  return Math.max(...names.map((b) => b.right))
}

function hasStaffLabels(
  lines: readonly string[],
  matched: ReadonlySet<number>,
  geometry: LineGeometry | undefined,
): boolean {
  const inMargin = marginNames(lines, matched, geometry)
  if (!inMargin || inMargin.length < MIN_STAFF_LABELS) return false
  const height = median(inMargin.map((b) => b.h))
  const labels = inMargin.filter((b) => b.h <= LABEL_HEIGHT_OUTLIER * height).sort((a, b) => a.y - b.y)
  const distinct: typeof labels = []
  for (const label of labels) {
    const last = distinct[distinct.length - 1]
    if (last && label.y - last.y < SAME_LINE_HEIGHTS * height) continue
    distinct.push(label)
  }
  if (distinct.length < MIN_STAFF_LABELS) return false

  const gaps = distinct.slice(1).map((label, i) => (label.y - distinct[i].y) / height)
  return median(gaps) >= STAFF_GAP_HEIGHTS
}

/** How many numbered parts stand in order down the left margin, a staff
 *  apart, from part 1. 0 when they are fewer than four. */
function partStaffCount(lines: readonly string[], geometry: LineGeometry | undefined): number {
  const placed = lineBoxes(lines, geometry)
  if (!placed) return 0
  const { boxes, width } = placed
  const labels = lines
    .flatMap((line, i) => {
      const box = boxes[i]
      const number = partNumber(line)
      return box && number !== undefined && box.left < LEFT_MARGIN * width ? [{ number, ...box }] : []
    })
    .sort((a, b) => a.y - b.y)
  const runs = labels.map((first) => {
    if (first.number !== 1) return 0
    let last = first
    for (const label of labels) {
      if (label.number !== last.number + 1) continue
      if (label.y - last.y < STAFF_GAP_HEIGHTS * last.h) continue
      if (Math.abs(label.left - first.left) > PART_STAFF_COLUMN_HEIGHTS * first.h) continue
      last = label
    }
    return last.number >= MIN_PART_STAVES ? last.number : 0
  })
  return Math.max(0, ...runs)
}

function partNumber(line: string): number | undefined {
  for (const pattern of PART_STAFF_LABELS) {
    const digit = pattern.exec(line)?.[1]
    if (digit) return /[lI]/.test(digit) ? 1 : parseInt(digit, 10)
  }
  return undefined
}

function median(xs: number[]): number {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
