/**
 * Spike (director score): find staves and the bars on each staff of a cleaned
 * part page, with pixel coordinates we can cut on. Works on a grayscale copy
 * at ANALYSIS_WIDTH; callers scale coordinates back to the source image.
 */
import sharp from "sharp"
import { STAFF_ANALYSIS_WIDTH, detectStaves as detectStaffGeometry, staffLineRow } from "@notegruva/core/music"

export const ANALYSIS_WIDTH = STAFF_ANALYSIS_WIDTH
const INK = 170

export interface Bar {
  /** Left and right x of the bar (analysis px). left is the previous barline. */
  left: number
  right: number
  /** True when this is the first bar on the staff (it carries clef and key). */
  first: boolean
  /** Multi-measure rest detected in this bar. */
  multiRest: boolean
}

export interface Staff {
  /** y of the top and bottom staff line (analysis px). */
  top: number
  bottom: number
  pitch: number
  /** x extent of the staff lines. */
  left: number
  right: number
  /** Skew: the staff's top line sits at refTop + shift[x]. */
  refTop: number
  shift: Float32Array
  bars: Bar[]
}

export interface PageLayout {
  width: number
  height: number
  scale: number
  staves: Staff[]
}

export interface Gray {
  data: Uint8Array
  w: number
  h: number
}

export async function loadGray(buf: Buffer): Promise<{ gray: Gray; scale: number }> {
  const meta = await sharp(buf).metadata()
  const scale = ANALYSIS_WIDTH / (meta.width ?? ANALYSIS_WIDTH)
  const w = ANALYSIS_WIDTH
  const h = Math.round((meta.height ?? 0) * scale)
  const raw = await sharp(buf).resize(w, h).grayscale().raw().toBuffer()
  return { gray: { data: new Uint8Array(raw.buffer, raw.byteOffset, raw.length), w, h }, scale }
}

function ink(g: Gray, x: number, y: number): boolean {
  return g.data[y * g.w + x] < INK
}

/**
 * A staff found on the page. `lines` are the reference rows; scans are never
 * perfectly straight, so `shift[x]` says how far the staff sits from them at
 * column x.
 */
interface Geo {
  lines: number[]
  shift: Float32Array
  pitch: number
}

function ly(geo: Geo, k: number, x: number): number {
  return staffLineRow(geo, k, x)
}

/** Longest vertical ink run through column x inside [y0, y1]. */
function vrun(g: Gray, x: number, y0: number, y1: number): number {
  let best = 0
  let cur = 0
  let gap = 0
  for (let y = Math.max(0, y0); y <= Math.min(g.h - 1, y1); y++) {
    if (ink(g, x, y)) {
      cur += 1 + gap
      gap = 0
      if (cur > best) best = cur
    } else if (cur > 0 && gap < 1) gap++
    else {
      cur = 0
      gap = 0
    }
  }
  return best
}

/** Ink fraction in a box (offsets from the local top line), skipping staff-line rows. */
function boxInk(g: Gray, geo: Geo, x0: number, x1: number, dy0: number, dy1: number): number {
  let n = 0
  let total = 0
  for (let x = Math.max(0, Math.round(x0)); x <= Math.min(g.w - 1, Math.round(x1)); x++) {
    const lineYs = [0, 1, 2, 3, 4].map((k) => ly(geo, k, x))
    const top = lineYs[0]
    for (let y = Math.max(0, Math.round(top + dy0)); y <= Math.min(g.h - 1, Math.round(top + dy1)); y++) {
      if (lineYs.some((l) => Math.abs(l - y) <= 1.5)) continue
      total++
      if (ink(g, x, y)) n++
    }
  }
  return total === 0 ? 0 : n / total
}

/** Staves from `@notegruva/image` (the detector moved there on 2026-12-10), plus the bars on each. */
export function detectStaves(g: Gray): Staff[] {
  return detectStaffGeometry({ data: g.data, width: g.w, height: g.h }).map((staff) => ({
    top: staff.top,
    bottom: staff.bottom,
    pitch: staff.pitch,
    left: staff.left,
    right: staff.right,
    shift: staff.shift,
    refTop: staff.lines[0],
    bars: findBars(g, staff, staff.left, staff.right),
  }))
}

function findBars(g: Gray, geo: Geo, left: number, right: number): Bar[] {
  const { pitch } = geo
  const cand: number[] = []
  for (let x = left; x <= right; x++) {
    const top = ly(geo, 0, x)
    const bottom = ly(geo, 4, x)
    if (vrun(g, x, top - 1, bottom + 1) < (bottom - top) * 0.97) continue
    // a barline does not stick out of the staff; a stem through ledger notes does
    const above = vrun(g, x, Math.round(top - pitch * 1.2), top - 2)
    const below = vrun(g, x, bottom + 2, Math.round(bottom + pitch * 1.2))
    if (above > pitch * 0.5 || below > pitch * 0.5) continue
    cand.push(x)
  }
  // group into runs, then merge runs close together (double, final and repeat bars)
  const runs: Array<[number, number]> = []
  for (const x of cand) {
    const last = runs[runs.length - 1]
    if (last && x - last[1] <= 2) last[1] = x
    else runs.push([x, x])
  }
  const h = pitch * 4
  const kept = runs.filter(([a, b]) => {
    if (b - a > pitch * 1.2) return false // a beam or a block, not a bar
    // a stem has a note head at one end; a barline has clean space on both sides
    const w = pitch * 1.1
    const ends: Array<[number, number]> = [
      [-pitch * 0.4, pitch * 0.9],
      [h - pitch * 0.9, h + pitch * 0.4],
    ]
    for (const [y0, y1] of ends) {
      if (boxInk(g, geo, a - w, a - 2, y0, y1) > 0.38) return false
      if (boxInk(g, geo, b + 2, b + w, y0, y1) > 0.38) return false
    }
    return true
  })
  const merged: Array<[number, number]> = []
  for (const r of kept) {
    const last = merged[merged.length - 1]
    if (last && r[0] - last[1] <= pitch * 1.3) last[1] = r[1]
    else merged.push([r[0], r[1]])
  }
  // drop a barline glued to the staff start (system bracket)
  const xs = merged.filter(([a]) => a - left > pitch * 1.5)
  const bars: Bar[] = []
  let prev = left
  for (const [a, b] of xs) {
    if (a - prev < pitch * 1.5) {
      prev = b
      continue
    }
    bars.push({ left: prev, right: b, first: bars.length === 0, multiRest: false })
    prev = b
  }
  if (right - prev > pitch * 4) {
    bars.push({ left: prev, right, first: bars.length === 0, multiRest: false })
  }
  for (const bar of bars) bar.multiRest = isMultiRest(g, geo, bar)
  return bars
}

/** A thick horizontal bar on the middle line: the longest such run must cover much of the bar. */
function isMultiRest(g: Gray, geo: Geo, bar: Bar): boolean {
  const { pitch } = geo
  let run = 0
  let best = 0
  for (let x = bar.left + 2; x <= bar.right - 2; x++) {
    const mid = ly(geo, 2, x)
    const l1 = ly(geo, 1, x)
    const l3 = ly(geo, 3, x)
    let t = mid
    while (t > l1 + 1 && ink(g, x, t - 1)) t--
    let b = mid
    while (b < l3 - 1 && ink(g, x, b + 1)) b++
    const thick = ink(g, x, mid) && b - t + 1 >= pitch * 0.45 && t > l1 + 1 && b < l3 - 1
    if (thick) {
      run++
      if (run > best) best = run
    } else run = 0
  }
  return best > pitch * 4 && best > (bar.right - bar.left) * 0.35
}

export async function analyzePage(buf: Buffer): Promise<{ layout: PageLayout; gray: Gray }> {
  const { gray, scale } = await loadGray(buf)
  return { layout: { width: gray.w, height: gray.h, scale, staves: detectStaves(gray) }, gray }
}

/** Debug overlay: staff boxes and barlines. */
export async function overlay(buf: Buffer, layout: PageLayout): Promise<Buffer> {
  const rects: string[] = []
  for (const s of layout.staves) {
    rects.push(`<rect x="${s.left}" y="${s.top}" width="${s.right - s.left}" height="${s.bottom - s.top}" fill="none" stroke="blue" stroke-width="1"/>`)
    s.bars.forEach((b, i) => {
      const color = b.multiRest ? "orange" : "red"
      rects.push(`<rect x="${b.left}" y="${s.top - 8}" width="${b.right - b.left}" height="${s.bottom - s.top + 16}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="2"/>`)
      rects.push(`<text x="${b.left + 4}" y="${s.bottom + 22}" font-size="16" fill="${color}">${i + 1}</text>`)
    })
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}">${rects.join("")}</svg>`
  return sharp(buf).resize(layout.width, layout.height).composite([{ input: Buffer.from(svg) }]).png().toBuffer()
}
