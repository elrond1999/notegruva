/**
 * Spike (director score): find staves and the bars on each staff of a cleaned
 * part page, with pixel coordinates we can cut on. Works on a grayscale copy
 * at ANALYSIS_WIDTH; callers scale coordinates back to the source image.
 */
import sharp from "sharp"

export const ANALYSIS_WIDTH = 2000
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

/** Rows that are staff lines: peaks of the row ink profile. */
export function findStaffLines(g: Gray): number[] {
  // only a middle strip: over the full width, a few tenths of a degree of
  // skew smear each line across many rows
  const x0 = Math.round(g.w * 0.3)
  const x1 = Math.round(g.w * 0.7)
  const prof = new Float64Array(g.h)
  for (let y = 0; y < g.h; y++) {
    let n = 0
    for (let x = x0; x < x1; x++) if (ink(g, x, y)) n++
    prof[y] = n
  }
  // a slightly skewed line spreads over 2-3 rows: smooth over 3 rows
  const sm = new Float64Array(g.h)
  for (let y = 1; y < g.h - 1; y++) sm[y] = prof[y - 1] + prof[y] + prof[y + 1]
  const centers: number[] = []
  for (let y = 4; y < g.h - 4; y++) {
    const v = sm[y]
    if (v < (x1 - x0) * 0.5) continue
    if (v < sm[y - 1] || v < sm[y + 1] || v < sm[y - 2] || v < sm[y + 2]) continue
    if (v === sm[y - 1]) continue
    // a line is a sharp peak; a dense band of notes is not
    if (sm[y - 4] > v * 0.6 && sm[y + 4] > v * 0.6) continue
    centers.push(y)
  }
  return centers
}

function groupStaves(lines: number[], strength: (y: number) => number): Array<{ lines: number[] }> {
  // dominant staff-line pitch: the most common gap between neighbouring lines
  const hist = new Map<number, number>()
  for (let i = 1; i < lines.length; i++) {
    const gp = Math.round(lines[i] - lines[i - 1])
    if (gp >= 8 && gp <= 40) hist.set(gp, (hist.get(gp) ?? 0) + 1)
  }
  let pitch = 0
  let best = 0
  for (const [gp, n] of hist) {
    const score = n + (hist.get(gp - 1) ?? 0) + (hist.get(gp + 1) ?? 0)
    if (score > best) {
      best = score
      pitch = gp
    }
  }
  if (pitch === 0) return []
  const near = (y: number): number | undefined => lines.find((l) => Math.abs(l - y) <= 2.5)
  // every chain of evenly spaced lines is a candidate; keep the strongest
  // non-overlapping ones (a text row just above a staff can start a chain too)
  const cands: Array<{ lines: number[]; score: number }> = []
  for (const y of lines) {
    const found = [y]
    for (let k = 1; k < 5; k++) {
      const n = near(found[k - 1] + pitch)
      if (n === undefined) break
      found.push(n)
    }
    if (found.length === 5) {
      cands.push({ lines: found, score: found.reduce((acc, l) => acc + strength(l), 0) })
    } else if (found.length === 4) {
      // a faded or short staff: infer the missing outer line
      const up = [found[0] - pitch, ...found]
      const down = [...found, found[3] + pitch]
      const pick = strength(up[0]) >= strength(down[4]) ? up : down
      cands.push({ lines: pick, score: found.reduce((acc, l) => acc + strength(l), 0) * 0.9 })
    }
  }
  cands.sort((x, y) => y.score - x.score)
  const out: Array<{ lines: number[] }> = []
  for (const c of cands) {
    const overlaps = out.some((o) => c.lines[0] <= o.lines[4] + pitch && c.lines[4] >= o.lines[0] - pitch)
    if (!overlaps) out.push({ lines: c.lines })
  }
  return out.sort((x, y) => x.lines[0] - y.lines[0])
}

function rowInk(g: Gray, y: number): number {
  if (y < 1 || y >= g.h - 1) return 0
  let n = 0
  for (let x = 0; x < g.w; x++) if (ink(g, x, y - 1) || ink(g, x, y) || ink(g, x, y + 1)) n++
  return n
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
  return Math.round(geo.lines[k] + geo.shift[Math.max(0, Math.min(geo.shift.length - 1, x))])
}

function trackShift(g: Gray, lines: number[], pitch: number): Float32Array {
  const step = 32
  const half = 48
  const maxDy = Math.max(4, Math.round(pitch * 0.45))
  const blocks: Array<number | null> = []
  for (let xc = 0; xc < g.w; xc += step) {
    let best = -1
    let bestDy = 0
    for (let dy = -maxDy; dy <= maxDy; dy++) {
      let n = 0
      for (let x = Math.max(0, xc - half); x < Math.min(g.w, xc + half); x++) {
        for (const l of lines) {
          const y = Math.round(l + dy)
          if (y >= 0 && y < g.h && ink(g, x, y)) n++
        }
      }
      if (n > best) {
        best = n
        bestDy = dy
      }
    }
    const window = Math.min(g.w, xc + half) - Math.max(0, xc - half)
    blocks.push(best >= window * 5 * 0.6 ? bestDy : null)
  }
  // fill blocks without staff from the nearest known block, walking outwards
  // from the middle so the staff body sets the trend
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
  // median of 5 to drop a block pulled off by a beam
  const med = filled.map((_, i) => {
    const win = filled.slice(Math.max(0, i - 2), i + 3).sort((x, y) => x - y)
    return win[Math.floor(win.length / 2)]
  })
  const shift = new Float32Array(g.w)
  for (let x = 0; x < g.w; x++) {
    const f = x / step
    const i = Math.min(med.length - 1, Math.floor(f))
    const j = Math.min(med.length - 1, i + 1)
    shift[x] = med[i] + (med[j] - med[i]) * (f - i)
  }
  return shift
}

/** How many of the 5 staff lines have ink at column x. */
function linesAt(g: Gray, x: number, geo: Geo): number {
  let n = 0
  for (let k = 0; k < 5; k++) {
    const yy = ly(geo, k, x)
    if (ink(g, x, yy) || ink(g, x, yy - 1) || ink(g, x, yy + 1)) n++
  }
  return n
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

export function detectStaves(g: Gray): Staff[] {
  const staves: Staff[] = []
  for (const { lines } of groupStaves(findStaffLines(g), (y) => rowInk(g, Math.round(y)))) {
    const pitch = (lines[4] - lines[0]) / 4
    const geo: Geo = { lines, pitch, shift: trackShift(g, lines, pitch) }

    // horizontal extent: columns where >=4 staff lines have ink, allow small gaps
    const on = new Uint8Array(g.w)
    for (let x = 0; x < g.w; x++) on[x] = linesAt(g, x, geo) >= 4 ? 1 : 0
    // segments of the staff (a Coda printed on the same row is its own segment)
    const segs: Array<[number, number]> = []
    let s = -1
    let gap = 0
    for (let x = 0; x <= g.w; x++) {
      if (x < g.w && on[x]) {
        if (s < 0) s = x
        gap = 0
      } else if (s >= 0) {
        gap++
        if (gap > pitch * 2.5 || x === g.w) {
          const e = x - gap
          if (e - s > pitch * 12) segs.push([s, e])
          s = -1
          gap = 0
        }
      }
    }
    for (const [left, right] of segs) {
      const mid = Math.round((left + right) / 2)
      staves.push({
        top: ly(geo, 0, mid),
        bottom: ly(geo, 4, mid),
        pitch,
        left,
        right,
        shift: geo.shift,
        refTop: lines[0],
        bars: findBars(g, geo, left, right),
      })
    }
  }
  return staves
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
