/**
 * Spike: the reverse of main.mts. Cut the individual parts out of a full
 * score scan. In a score the bars are already lined up, so a barline is a
 * column that crosses most staves of the system. Each instrument's strip is
 * cut per bar, runs of empty bars become multi-bar rests, and the bars are
 * re-flowed into A4 part pages.
 *
 * Usage: TITLE="<song>" npx tsx scripts/spike-director-score/score-to-parts.mts <outDir> <page.png>...
 * (score pages in order; pages without a full system are skipped)
 */
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import sharp from "sharp"
import { PDFDocument } from "pdf-lib"
import { detectWithPaddle } from "../../../../packages/ocr/src/paddle.ts"
import { findEnclosedGlyphCandidates } from "../../../../packages/image/src/enclosed-glyphs.ts"
import { analyzePage, type Gray, type PageLayout, type Staff } from "./detect.mts"
import { commonPrefix } from "./header.mts"

const INK = 170

interface ScorePage {
  buf: Buffer
  layout: PageLayout
  gray: Gray
  /** system barline x positions (analysis px), left to right, incl. the final one */
  barlines: number[]
  /** boxed bar numbers / letters printed over the system, by bar index on this page */
  marks: Map<number, string>
}

/** One bar of one instrument, in source px. */
interface Cell {
  page: number
  x0: number
  x1: number
  /** owned vertical band (source px) and the staff top inside it */
  y0: number
  y1: number
  top: number
  pitch: number
  empty: boolean
  bar: number
  mark?: string
}

function ink(g: Gray, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < g.w && y < g.h && g.data[y * g.w + x] < INK
}

function staffTopAt(s: Staff, x: number): number {
  return s.refTop + s.shift[Math.max(0, Math.min(s.shift.length - 1, Math.round(x)))]
}

/** Columns that cross the full height of most staves are system barlines. */
function systemBarlines(g: Gray, staves: Staff[]): number[] {
  const left = Math.min(...staves.map((s) => s.left))
  const right = Math.max(...staves.map((s) => s.right))
  const hits = new Uint16Array(g.w)
  for (const s of staves) {
    for (let x = left; x <= right; x++) {
      const top = Math.round(staffTopAt(s, x))
      const bottom = Math.round(top + s.pitch * 4)
      let run = 0
      let best = 0
      for (let y = top - 1; y <= bottom + 1; y++) {
        if (ink(g, x, y)) {
          run++
          if (run > best) best = run
        } else run = 0
      }
      if (best >= (bottom - top) * 0.92) hits[x]++
    }
  }
  const need = Math.ceil(staves.length * 0.6)
  const runs: Array<[number, number]> = []
  for (let x = left; x <= right; x++) {
    if (hits[x] < need) continue
    const last = runs[runs.length - 1]
    if (last && x - last[1] <= 2) last[1] = x
    else runs.push([x, x])
  }
  // double / final / repeat bars are one barline
  const pitch = staves[0].pitch
  const merged: Array<[number, number]> = []
  for (const r of runs) {
    const last = merged[merged.length - 1]
    if (last && r[0] - last[1] <= pitch * 1.3) last[1] = r[1]
    else merged.push([r[0], r[1]])
  }
  // the system's opening line is not a bar division
  return merged.filter(([a]) => a - left > pitch * 3).map(([, b]) => b)
}

/** Ink per column in a staff's band. */
function columnInk(g: Gray, s: Staff, x: number, yTop: number, yBottom: number): number {
  let n = 0
  const top = staffTopAt(s, x) - s.pitch * 4
  for (let y = Math.round(Math.max(yTop, top)); y <= Math.round(yBottom); y++) if (ink(g, x, y)) n++
  return n
}

/**
 * Ink a column holds when it crosses nothing but the staff lines: low
 * percentile over the whole staff. Low-res scans draw lines 3-4 px thick and
 * blurred, so "skip the line rows" undercounts them; a baseline does not.
 */
function lineBaseline(g: Gray, s: Staff, yTop: number, yBottom: number): number {
  const v: number[] = []
  for (let x = s.left; x <= s.right; x += 2) v.push(columnInk(g, s, x, yTop, yBottom))
  v.sort((a, b) => a - b)
  return v[Math.floor(v.length * 0.2)]
}

/** True when a bar of one staff holds nothing but staff lines and a whole rest. */
function isEmptyBar(g: Gray, s: Staff, x0: number, x1: number, yTop: number, yBottom: number, base: number): boolean {
  const p = s.pitch
  let extra = 0
  for (let x = Math.round(x0 + p * 0.8); x <= Math.round(x1 - p * 0.8); x++) {
    extra += Math.max(0, columnInk(g, s, x, yTop, yBottom) - base - 1)
  }
  // a whole rest is about 1.2 x 0.5 staff spaces of ink
  return extra <= p * p * 1.6
}

async function readLabels(src: Buffer, page: ScorePage): Promise<string[]> {
  const inv = 1 / page.layout.scale
  const meta = await sharp(src).metadata()
  const out: string[] = []
  for (const s of page.layout.staves) {
    const top = Math.max(0, Math.round((s.top - s.pitch * 1.5) * inv))
    const h = Math.round(s.pitch * 7 * inv)
    const w = Math.round((s.left - 4) * inv)
    if (w < 8) {
      out.push("")
      continue
    }
    const png = await sharp(src)
      .extract({ left: 0, top, width: Math.min(w, meta.width ?? w), height: Math.min(h, (meta.height ?? h) - top) })
      .extend({ top: 10, bottom: 10, left: 10, right: 10, background: "white" })
      .resize({ width: (w + 20) * 3 })
      .png()
      .toBuffer()
    const lines = await detectWithPaddle(png)
    out.push(lines.map((l) => l.text.trim()).filter(Boolean).join(" "))
  }
  return out
}

/** Boxed numbers / letters above the top staff, mapped to the bar they start. */
async function readSystemMarks(src: Buffer, page: ScorePage): Promise<Map<number, string>> {
  const marks = new Map<number, string>()
  const { gray, layout } = page
  const first = layout.staves[0]
  const inv = 1 / layout.scale
  const starts = [first.left, ...page.barlines.slice(0, -1)]
  for (const c of findEnclosedGlyphCandidates(gray.data, gray.w, gray.h)) {
    if (c.top + c.height > first.top + first.pitch || c.top < first.top - first.pitch * 8) continue
    const ix = c.width * 0.14
    const iy = c.height * 0.14
    const left = Math.round((c.left + ix) * inv)
    const top = Math.round((c.top + iy) * inv)
    const png = await sharp(src)
      .extract({ left, top, width: Math.max(4, Math.round((c.width - 2 * ix) * inv)), height: Math.max(4, Math.round((c.height - 2 * iy) * inv)) })
      .extend({ top: 12, bottom: 12, left: 12, right: 12, background: "white" })
      .resize({ height: 160 })
      .png()
      .toBuffer()
    const text = (await detectWithPaddle(png)).map((l) => l.text).join("").replace(/[^0-9A-Z]/g, "")
    if (!/^(\d{1,3}|[A-Z])$/.test(text)) continue
    let bi = 0
    let dist = Infinity
    starts.forEach((x, i) => {
      if (Math.abs(x - c.left) < dist) {
        dist = Math.abs(x - c.left)
        bi = i
      }
    })
    marks.set(bi, text)
  }
  return marks
}

// ---------------------------------------------------------------------------
// Part layout
// ---------------------------------------------------------------------------

const DPI = 300
const PAGE_W = Math.round((210 / 25.4) * DPI)
const PAGE_H = Math.round((297 / 25.4) * DPI)
const MARGIN = 140
/** staff space in the part: 1.75 mm, a normal part staff (7 mm tall) */
const P = 21
const ROW_H = P * 4 + P * 7.5

interface Item {
  kind: "bar" | "rest"
  width: number
  cells: Cell[]
  bar: number
  mark?: string
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

async function cropCell(src: Buffer, c: Cell, x0: number, x1: number): Promise<{ buf: Buffer; w: number; h: number; staffY: number } | null> {
  const meta = await sharp(src).metadata()
  const left = Math.max(0, Math.round(x0))
  const width = Math.min((meta.width ?? 0) - left, Math.round(x1 - x0))
  const top = Math.max(0, Math.round(c.y0))
  const height = Math.min((meta.height ?? 0) - top, Math.round(c.y1 - c.y0))
  if (width < 2 || height < 2) return null
  const k = P / c.pitch
  const w = Math.max(1, Math.round(width * k))
  const h = Math.max(1, Math.round(height * k))
  const buf = await sharp(src).extract({ left, top, width, height }).resize(w, h, { kernel: "lanczos3" }).grayscale().png().toBuffer()
  return { buf, w, h, staffY: (c.top - top) * k }
}

async function renderPart(name: string, title: string, sources: Buffer[], cells: Cell[], header: Cell | null, headerW: number): Promise<Buffer[]> {
  // items: real bars, and runs of empty bars folded into one multi-bar rest
  const items: Item[] = []
  for (let i = 0; i < cells.length; ) {
    const c = cells[i]
    if (c.empty) {
      let j = i + 1
      // a rehearsal mark starts a new rest: players count from it
      while (j < cells.length && cells[j].empty && !cells[j].mark) j++
      const run = cells.slice(i, j)
      items.push(run.length > 1
        ? { kind: "rest", width: P * 7, cells: run, bar: c.bar, mark: c.mark }
        : { kind: "bar", width: ((c.x1 - c.x0) * P) / c.pitch, cells: run, bar: c.bar, mark: c.mark })
      i = j
    } else {
      items.push({ kind: "bar", width: ((c.x1 - c.x0) * P) / c.pitch, cells: [c], bar: c.bar, mark: c.mark })
      i++
    }
  }
  const headerPx = header ? (headerW * P) / header.pitch : P * 5
  const lineW = PAGE_W - 2 * MARGIN - headerPx
  const lines: Item[][] = []
  let cur: Item[] = []
  let used = 0
  for (const it of items) {
    if (cur.length && used + it.width > lineW) {
      lines.push(cur)
      cur = []
      used = 0
    }
    cur.push(it)
    used += it.width
  }
  if (cur.length) lines.push(cur)

  const pages: Buffer[] = []
  let svg: string[] = []
  let placed: Array<{ input: Buffer; left: number; top: number }> = []
  let y = 0
  const startPage = (): void => {
    svg = []
    placed = []
    y = MARGIN
    if (pages.length === 0) {
      svg.push(`<text x="${PAGE_W / 2}" y="${y + 60}" font-family="Georgia, serif" font-size="70" font-weight="bold" text-anchor="middle">${escapeXml(title)}</text>`)
      svg.push(`<text x="${MARGIN}" y="${y + 130}" font-family="Georgia, serif" font-size="44" font-weight="bold">${escapeXml(name)}</text>`)
      svg.push(`<text x="${PAGE_W - MARGIN}" y="${y + 130}" font-family="Georgia, serif" font-size="28" text-anchor="end">Stemme skåret ut fra partituret (prototype)</text>`)
      y += 190
    } else {
      svg.push(`<text x="${MARGIN}" y="${MARGIN - 40}" font-family="Georgia, serif" font-size="30">${escapeXml(name)} · ${escapeXml(title)} · ${pages.length + 1}</text>`)
    }
  }
  const flush = async (): Promise<void> => {
    const base = await sharp({ create: { width: PAGE_W, height: PAGE_H, channels: 3, background: "white" } })
      .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${PAGE_H}">${svg.join("")}</svg>`), left: 0, top: 0 }])
      .png()
      .toBuffer()
    pages.push(await sharp(base).composite(placed.map((p) => ({ ...p, blend: "multiply" as const }))).png().toBuffer())
  }
  startPage()
  for (let li = 0; li < lines.length; li++) {
    if (y + ROW_H > PAGE_H - MARGIN) {
      await flush()
      startPage()
    }
    const line = lines[li]
    const natural = line.reduce((s, it) => s + it.width, 0)
    const stretch = li === lines.length - 1 ? Math.min(1.3, lineW / natural) : lineW / natural
    const staffTop = y + P * 3.5
    const x0 = MARGIN
    let x = x0 + headerPx
    const xEnd = x0 + headerPx + natural * stretch
    svg.push([0, 1, 2, 3, 4].map((k) => `<line x1="${x0}" x2="${xEnd}" y1="${staffTop + k * P}" y2="${staffTop + k * P}" stroke="black" stroke-width="2"/>`).join(""))
    svg.push(`<text x="${x0}" y="${staffTop - P * 2.2}" font-family="Georgia, serif" font-size="26" font-style="italic">${line[0].bar}</text>`)
    if (header) {
      const h = await cropCell(sources[header.page], header, header.x0, header.x0 + headerW)
      if (h) placed.push({ input: h.buf, left: Math.round(x0), top: Math.round(staffTop - h.staffY) })
    }
    for (const it of line) {
      const w = it.width * stretch
      if (it.mark) {
        svg.push(`<rect x="${x + 4}" y="${staffTop - P * 3.3}" width="${it.mark.length * 22 + 20}" height="44" fill="white" stroke="black" stroke-width="3"/>`)
        svg.push(`<text x="${x + 14}" y="${staffTop - P * 3.3 + 34}" font-family="Georgia, serif" font-size="32" font-weight="bold">${escapeXml(it.mark)}</text>`)
      }
      if (it.kind === "rest") {
        // multi-bar rest: thick bar on the middle line, count above
        svg.push(`<rect x="${x + w * 0.15}" y="${staffTop + P * 1.6}" width="${w * 0.7}" height="${P * 0.8}" fill="black"/>`)
        svg.push(`<line x1="${x + w * 0.15}" x2="${x + w * 0.15}" y1="${staffTop + P}" y2="${staffTop + P * 3}" stroke="black" stroke-width="3"/>`)
        svg.push(`<line x1="${x + w * 0.85}" x2="${x + w * 0.85}" y1="${staffTop + P}" y2="${staffTop + P * 3}" stroke="black" stroke-width="3"/>`)
        svg.push(`<text x="${x + w / 2}" y="${staffTop - P * 0.5}" font-family="Georgia, serif" font-size="44" font-weight="bold" text-anchor="middle">${it.cells.length}</text>`)
      } else {
        const c = it.cells[0]
        const crop = await cropCell(sources[c.page], c, c.x0, c.x1)
        if (crop) {
          const buf = Math.abs(crop.w - w) > 2 ? await sharp(crop.buf).resize(Math.max(1, Math.round(w - 4)), crop.h, { fit: "fill" }).png().toBuffer() : crop.buf
          placed.push({ input: buf, left: Math.round(x + 2), top: Math.round(staffTop - crop.staffY) })
        }
      }
      x += w
      svg.push(`<line x1="${x}" x2="${x}" y1="${staffTop}" y2="${staffTop + P * 4}" stroke="black" stroke-width="3"/>`)
    }
    y += ROW_H
  }
  await flush()
  return pages
}

async function main(): Promise<void> {
  const [outDir, ...files] = process.argv.slice(2)
  await mkdir(outDir, { recursive: true })
  const pages: ScorePage[] = []
  const sources: Buffer[] = []
  for (const f of files) {
    const buf = await readFile(f)
    const { layout, gray } = await analyzePage(buf)
    if (layout.staves.length < 4) continue
    const page: ScorePage = { buf, layout, gray, barlines: systemBarlines(gray, layout.staves), marks: new Map() }
    page.marks = await readSystemMarks(buf, page)
    pages.push(page)
    sources.push(buf)
    console.log(`${path.basename(f)}: ${layout.staves.length} staves, ${page.barlines.length} bars, marks ${[...page.marks].map(([b, m]) => `${m}@${b + 1}`).join(" ")}`)
  }
  const nStaves = pages[0].layout.staves.length
  if (pages.some((p) => p.layout.staves.length !== nStaves)) {
    console.log("WARNING: staff count changes between pages; this spike maps staves by position only")
  }
  const labels = await readLabels(pages[0].buf, pages[0])
  console.log("labels:", labels.join(" | "))

  // cut every bar of every staff
  const cellsByStaff: Cell[][] = Array.from({ length: nStaves }, () => [])
  let barNo = 1
  pages.forEach((page, pi) => {
    const { layout, gray, barlines } = page
    const inv = 1 / layout.scale
    const starts = [layout.staves[0].left, ...barlines.slice(0, -1)]
    const baselines = layout.staves.map((s, si) => {
      const prev = layout.staves[si - 1]
      const next = layout.staves[si + 1]
      const yTop = prev ? (prev.top + prev.pitch * 4 + s.top) / 2 : s.top - s.pitch * 4
      const yBottom = next ? (s.top + s.pitch * 4 + next.top) / 2 : s.top + s.pitch * 8
      return lineBaseline(gray, s, yTop + s.pitch * 0.5, yBottom - s.pitch * 0.5)
    })
    starts.forEach((bx0, bi) => {
      const bx1 = barlines[bi]
      layout.staves.forEach((s, si) => {
        if (si >= nStaves) return
        const prev = layout.staves[si - 1]
        const next = layout.staves[si + 1]
        // each staff owns the space halfway to its neighbours
        const yTop = prev ? (prev.top + prev.pitch * 4 + s.top) / 2 : s.top - s.pitch * 4
        const yBottom = next ? (s.top + s.pitch * 4 + next.top) / 2 : s.top + s.pitch * 8
        const mid = (bx0 + bx1) / 2
        // the first bar of a system carries clef and key: cut them off, the part draws its own
        const x0 = bi === 0 ? bx0 + headerWidths[si] : bx0 + 2
        cellsByStaff[si].push({
          page: pi,
          x0: x0 * inv,
          x1: (bx1 - Math.max(2, s.pitch * 0.3)) * inv,
          y0: yTop * inv,
          y1: yBottom * inv,
          top: staffTopAt(s, mid) * inv,
          pitch: s.pitch * inv,
          // first bar of a page: skip a margin past the clef and key so their edge is not "music"
          empty: isEmptyBar(gray, s, bi === 0 ? Math.max(x0, bx0 + (bx1 - bx0) * 0.35) : x0, bx1, yTop + s.pitch * 0.5, yBottom - s.pitch * 0.5, baselines[si]),
          bar: barNo + bi,
          mark: page.marks.get(bi),
        })
      })
    })
    barNo += starts.length
  })

  const title = process.env.TITLE ?? "Stemmer"
  const all: Buffer[] = []
  for (let si = 0; si < nStaves; si++) {
    const name = labels[si] || `Stemme ${si + 1}`
    const cells = cellsByStaff[si]
    // clef + key from page 2 (page 1 also has the time signature)
    const hp = Math.min(1, pages.length - 1)
    const own = cells.find((c) => c.page === hp) ?? cells[0]
    const hs = pages[hp].layout.staves[si]
    // start a little inside the staff: the score's thick system bracket sits on its left edge
    const header: Cell = { ...own, x0: (hs.left + hs.pitch * 0.7) / pages[hp].layout.scale, top: staffTopAt(hs, hs.left + 4) / pages[hp].layout.scale }
    const parts = await renderPart(name, title, sources, cells, header, (headerWidths[si] - hs.pitch * 0.7) / pages[hp].layout.scale)
    const empties = cells.filter((c) => c.empty).length
    console.log(`${String(si + 1).padStart(2)} ${name.padEnd(14)} ${cells.length} bars, ${empties} empty, ${parts.length} page(s)`)
    const doc = await PDFDocument.create()
    for (const [i, pg] of parts.entries()) {
      const img = await doc.embedJpg(await sharp(pg).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer())
      const page = doc.addPage([595.28, 841.89])
      page.drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 })
      if (i === 0) await writeFile(path.join(outDir, `part-${String(si + 1).padStart(2, "0")}.png`), pg)
    }
    await writeFile(path.join(outDir, `part-${String(si + 1).padStart(2, "0")}-${name.replace(/\W+/g, "_")}.pdf`), await doc.save())
    all.push(...parts)
  }
  const doc = await PDFDocument.create()
  for (const pg of all) {
    const img = await doc.embedJpg(await sharp(pg).jpeg({ quality: 85 }).toBuffer())
    doc.addPage([595.28, 841.89]).drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 })
  }
  await writeFile(path.join(outDir, "all-parts.pdf"), await doc.save())
}

// clef + key width per staff position: the widest prefix the same staff shares
// on consecutive pages (page 1 is skipped, it also carries the time signature)
let headerWidths: number[] = []

async function computeHeaderWidths(files: string[]): Promise<void> {
  const analyzed = []
  for (const f of files.slice(1, 4)) analyzed.push(await analyzePage(await readFile(f)))
  headerWidths = analyzed[0].layout.staves.map((s, si) => {
    const ws: number[] = []
    for (let i = 0; i + 1 < analyzed.length; i++) {
      const a = analyzed[i].layout.staves[si]
      const b = analyzed[i + 1].layout.staves[si]
      if (a && b) ws.push(commonPrefix(analyzed[i].gray, a, b, analyzed[i + 1].gray))
    }
    const w = ws.length ? Math.max(...ws) : s.pitch * 6
    return Math.min(w, s.pitch * 14) + Math.round(s.pitch * 0.6)
  })
}

await computeHeaderWidths(process.argv.slice(3))
await main()
