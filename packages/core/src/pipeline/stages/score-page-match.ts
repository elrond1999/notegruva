/**
 * Two scans of one full-score page: the dedupe stage's own test for them
 * (docs/spec.md, *Dedupe*, two scans of a score page).
 *
 * The stage's usual signals fail on a score. Every page of one score has the
 * same staves in the same places, so the 9x8 image hash of two different
 * pages is about as close as that of two scans of one page (8 to 12 bits
 * against 1 to 7 on *Home for Christmas*). And OCR of a score page is mostly
 * noise read off the notes ("e", "o", "1 4", "mp mp") plus the staff labels,
 * which every page repeats, so text similarity does not separate them either.
 *
 * What does: where OCR found something on the page. Two scans of one page
 * have their boxes in the same places, with whatever text OCR made of them;
 * another page of the score has its boxes along the same staves but at other
 * bars. So the test lines one page up on the other, by the lines both read
 * once (title, staff labels), and counts how many of its boxes in the music
 * (right of the staff labels) have a box of the other page on the same spot.
 * Some do by chance, more on a page dense with notes. The chance is measured
 * on the pair itself: the same count with the page moved sideways by a few
 * staff heights, along its staves. The match is the share at the true place
 * minus that chance share, taken both ways, the lower of the two.
 *
 * Pure, no I/O.
 */
import { matchInstruments, staffLabelEnd } from "@notegruva/parser"
import { normalizeOcrText } from "../../text/similarity.js"

/** An OCR box of a page: its text and where it sits, in page pixels. */
export interface PageBox {
  text: string
  centerX: number
  centerY: number
  height: number
}

interface Box {
  x: number
  y: number
  h: number
  /** Normalized text (`normalizeOcrText`). */
  key: string
  left: number
}

/** A score page made ready for `matchScorePages`. */
export interface ScorePage {
  boxes: Box[]
  /** The boxes right of the staff labels: what the page prints of its bars. */
  music: Box[]
  /** Text read exactly once on the page, three characters or more, by text:
   *  what two scans of the page can be lined up by. */
  once: Map<string, Box>
  /** Median box height. */
  lineHeight: number
  /** Boxes by row (`y / lineHeight`), to find a box near a spot quickly. */
  rows: Map<number, Box[]>
}

/** Rough glyph width as a share of the box height, as in the parser. */
const CHAR_WIDTH_PER_HEIGHT = 0.4

/** Where the music starts, as a share of the page width, on a score page
 *  whose staff labels OCR did not read (the parser called it a score by its
 *  heading). Staff labels end before it on every score page seen. */
const FALLBACK_LABEL_END = 0.12

/** A page with fewer boxes in its music says too little: the shares below
 *  would be one or two boxes either way. */
export const SCORE_MIN_MUSIC_BOXES = 8

/** A box of the other page counts as on the same spot this far off, in box
 *  heights: one up or down, one and a half sideways (a box is wider than
 *  high). Measured 2026-11-17: tighter (half or three quarters of that)
 *  separated real pairs from other pages worse, since the alignment is only
 *  good to a fraction of a line. */
const SAME_SPOT_HEIGHTS = 1
const SAME_SPOT_WIDTHS = 1.5

/** The sideways moves, in box heights, that measure the chance share. They
 *  keep the page on its staves and put it at other bars. */
const CHANCE_SHIFTS = [-16, -8, -4, 4, 8, 16]

/** Two anchors closer than this many box heights say little about the
 *  scale between the scans. */
const MIN_ANCHOR_SPAN = 10

/** Two scans of a page are made at about the same resolution. A scale
 *  outside this range means the anchors were matched wrong. */
const MIN_SCALE = 0.8
const MAX_SCALE = 1.25

const MIN_ANCHORS = 3

function median(xs: readonly number[]): number {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** Read a score page's OCR boxes (the extract stage's `rawLines`). */
export function readScorePage(lines: readonly PageBox[]): ScorePage {
  const kept = lines.filter((l) => l.height > 0 && l.text.trim().length > 0)
  const texts = kept.map((l) => l.text.trim())
  const boxes = kept.map((l, i): Box => ({
    x: l.centerX,
    y: l.centerY,
    h: l.height,
    key: normalizeOcrText(l.text),
    left: l.centerX - (texts[i].length * l.height * CHAR_WIDTH_PER_HEIGHT) / 2,
  }))
  const width = Math.max(0, ...kept.map((l, i) => l.centerX + (texts[i].length * l.height * CHAR_WIDTH_PER_HEIGHT) / 2))
  const geometry = {
    centerX: kept.map((l) => l.centerX),
    centerY: kept.map((l) => l.centerY),
    heights: kept.map((l) => l.height),
  }
  const { matchedIndices } = matchInstruments(texts, undefined, geometry)
  const labelEnd = staffLabelEnd(texts, matchedIndices, geometry) ?? FALLBACK_LABEL_END * width
  const music = boxes.filter((b) => b.left > labelEnd)

  const byKey = new Map<string, Box[]>()
  for (const b of boxes) {
    if (b.key.replace(/\s/g, "").length < 3) continue
    byKey.set(b.key, [...(byKey.get(b.key) ?? []), b])
  }
  const once = new Map([...byKey].filter(([, bs]) => bs.length === 1).map(([key, bs]) => [key, bs[0]]))

  const lineHeight = boxes.length > 0 ? median(boxes.map((b) => b.h)) : 0
  const rows = new Map<number, Box[]>()
  for (const b of boxes) {
    const row = Math.floor(b.y / lineHeight)
    rows.set(row, [...(rows.get(row) ?? []), b])
  }
  return { boxes, music, once, lineHeight, rows }
}

interface Placement {
  scale: number
  dx: number
  dy: number
}

/** How page `a` lies on page `b`: scale and offset, from the text both read
 *  exactly once. Undefined when they share too little of it. */
function place(a: ScorePage, b: ScorePage): Placement | undefined {
  const anchors: Array<[Box, Box]> = []
  for (const [key, boxA] of a.once) {
    const boxB = b.once.get(key)
    if (boxB) anchors.push([boxA, boxB])
  }
  if (anchors.length < MIN_ANCHORS) return undefined
  const scales: number[] = []
  for (let i = 0; i < anchors.length; i++) {
    for (let j = i + 1; j < anchors.length; j++) {
      const [a1, b1] = anchors[i]
      const [a2, b2] = anchors[j]
      const spanA = Math.hypot(a1.x - a2.x, a1.y - a2.y)
      if (spanA <= MIN_ANCHOR_SPAN * a1.h) continue
      scales.push(Math.hypot(b1.x - b2.x, b1.y - b2.y) / spanA)
    }
  }
  if (scales.length === 0) return undefined
  const scale = median(scales)
  if (scale < MIN_SCALE || scale > MAX_SCALE) return undefined
  return {
    scale,
    dx: median(anchors.map(([p, q]) => q.x - scale * p.x)),
    dy: median(anchors.map(([p, q]) => q.y - scale * p.y)),
  }
}

/** Whether page `b` has a box on the spot (x, y). */
function hasBoxAt(b: ScorePage, x: number, y: number): boolean {
  const h = b.lineHeight
  const row = Math.floor(y / h)
  for (let r = row - 1; r <= row + 1; r++) {
    for (const box of b.rows.get(r) ?? []) {
      if (Math.abs(box.x - x) <= SAME_SPOT_WIDTHS * h && Math.abs(box.y - y) <= SAME_SPOT_HEIGHTS * h) {
        return true
      }
    }
  }
  return false
}

/** The match one way: the share of `a`'s music on a spot where `b` has a
 *  box, minus the chance share. Undefined when the pages cannot be lined up. */
function matchOneWay(a: ScorePage, b: ScorePage): number | undefined {
  const at = place(a, b)
  if (!at) return undefined
  const share = (shift: number) =>
    a.music.filter((box) => hasBoxAt(b, at.scale * box.x + at.dx + shift, at.scale * box.y + at.dy)).length /
    a.music.length
  const chance = CHANCE_SHIFTS.reduce((sum, k) => sum + share(k * b.lineHeight), 0) / CHANCE_SHIFTS.length
  return share(0) - chance
}

/**
 * How well two score pages match as scans of one page, both ways, the lower
 * of the two: 0 is chance, higher is more alike. Undefined when either page
 * has too little music read, or the two cannot be lined up (they share fewer
 * than three lines of text read once on each).
 *
 * Measured on production on 2026-11-17 (every pair of score pages of a set,
 * 1546 pairs): the 6 pairs of the twice-scanned *Home for Christmas* score
 * 0.31 to 0.46; two different pages at most 0.26 (*Mambo*, two pages of one
 * repeated section, 20 image-hash bits apart), and at most 0.16 among pages
 * within 10 bits.
 */
export function matchScorePages(a: ScorePage, b: ScorePage): number | undefined {
  if (a.music.length < SCORE_MIN_MUSIC_BOXES || b.music.length < SCORE_MIN_MUSIC_BOXES) return undefined
  const ab = matchOneWay(a, b)
  const ba = matchOneWay(b, a)
  if (ab === undefined || ba === undefined) return undefined
  return Math.min(ab, ba)
}
