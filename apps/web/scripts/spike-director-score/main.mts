/**
 * Spike: build a director score from the part scans of one note set.
 *
 * Cuts every bar out of every part, numbers the bars (multi-bar rests counted,
 * boxed bar numbers and rehearsal letters used to correct drift), then pastes
 * bar N of every part into one column of a score system. Output:
 *   score-pages.pdf      A4 portrait pages in reading order
 *   booklet-A3.pdf       A3 landscape sheets, fold in the middle (A4 pages)
 *   booklet-A4.pdf       A4 landscape sheets, fold in the middle (A5 pages)
 *   report.txt           per part: bars found, anchors, disagreements
 *
 * Usage: npx tsx scripts/spike-director-score/main.mts <noteSetId> <outDir>
 * Reads prod via DATABASE_URL in apps/web/.env.local (read-only queries).
 */
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import sharp from "sharp"
import { PDFDocument } from "pdf-lib"
import { INSTRUMENT_GROUPS } from "../../../../packages/parser/src/groups.ts"
import { analyzePage, overlay, type Gray, type PageLayout } from "./detect.mts"
import { readMarks, type BarMarks } from "./numbers.mts"
import { headerWidth } from "./header.mts"
import { getStorage } from "../../src/lib/storage/index.js"

interface Instrument {
  name?: string
  voice?: number | string
  key?: string
  clef?: string
  group?: string
}

interface PageRow {
  id: string
  sortOrder: number
  url: string
  instrument: Instrument
}

/** One bar cut from a part, in source (full-res) pixel coordinates. */
interface Cut {
  page: number
  /** x range of the music (barlines excluded), full-res px */
  x0: number
  x1: number
  /** y of the top staff line at the bar's middle, full-res px */
  top: number
  /** staff line pitch, full-res px */
  pitch: number
  /** bars this cut stands for (1, or n for a multi-bar rest) */
  count: number
  /** first bar number */
  start: number
  /** bar is at the start of a line in the part */
  lineStart: boolean
  restCountRead: boolean
  marks: BarMarks
}

interface Part {
  label: string
  short: string
  order: number
  pages: Buffer[]
  /** header (clef + key) crop for the score's system starts */
  header: { page: number; x0: number; x1: number; top: number; pitch: number } | null
  cuts: Cut[]
  notes: string[]
}

const WITHIN_GROUP = [
  "piccolo", "flute", "oboe", "english horn", "clarinet eb", "clarinet", "alto clarinet",
  "bass clarinet", "bassoon", "alto sax", "tenor sax", "baritone sax", "cornet", "trumpet",
  "flugelhorn", "horn", "baritone", "euphonium", "trombone", "bass trombone", "tuba",
  "electric bass", "string bass", "timpani", "mallet", "percussion",
]

function sh(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 })
}

async function loadRows(noteSetId: string): Promise<PageRow[]> {
  const env = await readFile(path.join(import.meta.dirname, "../../.env.local"), "utf-8")
  const url = env.match(/^DATABASE_URL=(.+)$/m)?.[1].replace(/^['"]|['"]$/g, "")
  if (!url) throw new Error("DATABASE_URL missing in apps/web/.env.local")
  if (!/^[\w-]+$/.test(noteSetId)) throw new Error("bad note set id")
  const out = sh("psql", [url, "-At", "-F", "\t", "-c", "set default_transaction_read_only=on", "-c", `
    select id, sort_order, cleaned_blob_url, assigned_instrument::text from files
    where note_set_id = '${noteSetId}' and page_category = 'instrument'
      and ignored_at is null and duplicate_of_id is null and cleaned_blob_url is not null
      and assigned_instrument is not null
    order by sort_order, id`])
  return out.split("\n").filter((l) => l.includes("\t")).map((l) => {
    const [id, so, u, inst] = l.split("\t")
    return { id, sortOrder: Number(so), url: u, instrument: JSON.parse(inst) as Instrument }
  })
}

async function fetchPage(cacheDir: string, row: PageRow): Promise<Buffer> {
  const file = path.join(cacheDir, `${row.id}.png`)
  if (!existsSync(file)) {
    // The bucket is private: read with the app's key, never a plain fetch.
    await writeFile(file, await getStorage("remote").readBlobUrl(row.url))
  }
  return readFile(file)
}

function partOrder(i: Instrument): number {
  const g = INSTRUMENT_GROUPS.findIndex((x) => x.key === i.group)
  const name = (i.name ?? "").toLowerCase()
  let w = WITHIN_GROUP.indexOf(name)
  if (w < 0) w = WITHIN_GROUP.findIndex((n) => name.includes(n))
  const v = Number(i.voice) || 0
  return (g < 0 ? 99 : g) * 10000 + (w < 0 ? 99 : w) * 100 + v
}

function partLabel(i: Instrument): { label: string; short: string } {
  const name = (i.name ?? "?").replace(/\b\w/g, (c) => c.toUpperCase())
  const key = i.key ? ` in ${i.key}` : ""
  const voice = i.voice ? ` ${i.voice}` : ""
  const short = name.split(" ").map((w) => w.slice(0, 3)).join(". ") + "." + voice
  return { label: `${name}${key}${voice}`, short }
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

interface AnalyzedPage {
  buf: Buffer
  layout: PageLayout
  gray: Gray
  marks: BarMarks[][]
  header: number
}

async function analyzePart(pages: Buffer[], debugDir: string, label: string): Promise<{ analyzed: AnalyzedPage[] }> {
  const analyzed: AnalyzedPage[] = []
  for (let p = 0; p < pages.length; p++) {
    const { layout, gray } = await analyzePage(pages[p])
    const marks = await readMarks(pages[p], layout, gray)
    const header = headerWidth(gray, layout.staves)
    analyzed.push({ buf: pages[p], layout, gray, marks, header })
    await writeFile(path.join(debugDir, `${label.replace(/\W+/g, "_")}-p${p + 1}.png`), await overlay(pages[p], layout))
  }
  return { analyzed }
}

function buildCuts(part: Part, analyzed: AnalyzedPage[]): void {
  let cursor = 1
  let rowY = -1
  for (let p = 0; p < analyzed.length; p++) {
    const { layout, marks, header } = analyzed[p]
    const inv = 1 / layout.scale
    layout.staves.forEach((s, si) => {
      // a Coda segment on the same row as the previous staff is not a new line
      const newLine = s.top !== rowY
      rowY = s.top
      s.bars.forEach((b, bi) => {
        const m = marks[si][bi]
        const lineStart = bi === 0
        // strip the clef + key from bars that start a line; the score adds its own
        let left = b.left + 2
        if (lineStart && header > 0) left = Math.min(Math.max(left, s.left + header), b.right - s.pitch * 2)
        const right = b.right - Math.max(2, Math.round(s.pitch * 0.25))
        const mid = Math.round((b.left + b.right) / 2)
        const count = b.multiRest ? (m.restCount ?? 1) : 1
        part.cuts.push({
          page: p,
          x0: Math.round(left * inv),
          x1: Math.round(right * inv),
          top: Math.round((s.refTop + s.shift[mid]) * inv),
          pitch: s.pitch * inv,
          count,
          start: cursor,
          lineStart: lineStart && newLine,
          restCountRead: !b.multiRest || m.restCount !== undefined,
          marks: m,
        })
        cursor += count
      })
      // header from line 2 when there is one: line 1 also carries the time signature
      if (!part.header && si === Math.min(1, layout.staves.length - 1) && header > 0) {
        part.header = {
          page: p,
          x0: Math.round(s.left * inv),
          x1: Math.round((s.left + header) * inv),
          top: Math.round((s.refTop + s.shift[s.left + 4]) * inv),
          pitch: s.pitch * inv,
        }
      }
    })
  }
}

/**
 * Fix the numbering with printed anchors several parts agree on. Between two
 * anchors the bar count is known exactly (35 - 23 = 12 bars), so when our
 * count disagrees and the span has a multi-bar rest, the rest count is what
 * we got wrong (unread or misread): solve it. Otherwise snap at the anchor.
 */
function applyAnchors(part: Part, trusted: Map<string, number>): void {
  const keyOf = (c: Cut): string | undefined => (c.marks.anchorNumber !== undefined ? String(c.marks.anchorNumber) : c.marks.anchorLetter)
  const found: Array<{ idx: number; value: number; key: string }> = []
  part.cuts.forEach((c, idx) => {
    const key = keyOf(c)
    const value = key !== undefined ? trusted.get(key) : undefined
    if (key !== undefined && value !== undefined) found.push({ idx, value, key })
  })
  // longest chain that increases in value, with room for at least one bar per cut
  const chain: Array<{ idx: number; value: number; key: string }> = []
  const best: number[] = []
  const prev: number[] = []
  found.forEach((f, i) => {
    best[i] = 1
    prev[i] = -1
    for (let j = 0; j < i; j++) {
      const g = found[j]
      if (best[j] > 0 && g.value < f.value && f.idx > g.idx && best[j] + 1 > best[i]) {
        best[i] = best[j] + 1
        prev[i] = j
      }
    }
  })
  let end = best.indexOf(Math.max(0, ...best))
  while (end >= 0 && best[end] > 0) {
    chain.unshift(found[end])
    end = prev[end]
  }
  for (const f of found) if (!chain.includes(f)) part.notes.push(`ignored ${f.key} at cut ${f.idx}`)

  // solve each span between anchors (bar 1 at cut 0 is the implicit first anchor)
  const points = [{ idx: 0, value: 1, key: "start" }, ...chain.filter((c) => c.idx > 0)]
  for (let k = 0; k + 1 < points.length; k++) {
    const a = points[k]
    const b = points[k + 1]
    const span = part.cuts.slice(a.idx, b.idx)
    const need = b.value - a.value
    const have = span.reduce((s, c) => s + c.count, 0)
    if (have === need) continue
    const rests = span.filter((c) => c.count > 1 || !c.restCountRead || c.marks.restCount !== undefined)
    const multi = span.filter((c) => c.marks.restCount !== undefined || !c.restCountRead)
    const target = (multi.find((c) => !c.restCountRead) ?? multi.sort((x, y) => y.count - x.count)[0]) as Cut | undefined
    if (target && target.count + (need - have) >= 1) {
      part.notes.push(`${a.key}→${b.key}: counted ${have}, need ${need}: rest count ${target.count} → ${target.count + need - have}`)
      target.count += need - have
    } else if (have > need && span.every((c) => c.count === 1)) {
      // false barlines split bars: merge the narrowest neighbouring pair until it fits
      let extra = have - need
      while (extra > 0) {
        let bi = -1
        let bw = Infinity
        for (let i = a.idx; i + 1 < b.idx; i++) {
          const x = part.cuts[i]
          const y = part.cuts[i + 1]
          if (x.page !== y.page || y.lineStart || Math.abs(x.top - y.top) > x.pitch * 2) continue
          const w = y.x1 - x.x0
          if (w < bw) {
            bw = w
            bi = i
          }
        }
        if (bi < 0) break
        part.cuts[bi].x1 = part.cuts[bi + 1].x1
        part.cuts.splice(bi + 1, 1)
        for (const c of chain) if (c.idx > bi) c.idx--
        b.idx = Math.min(b.idx, part.cuts.length)
        extra--
      }
      part.notes.push(`${a.key}→${b.key}: counted ${have}, need ${need}: merged ${have - need - extra} false barline(s)`)
    } else {
      part.notes.push(`${a.key}→${b.key}: counted ${have}, need ${need}: snapping`)
    }
    void rests
  }
  // renumber, snapping at every anchor
  let cursor = 1
  const at = new Map(chain.map((c) => [c.idx, c.value]))
  part.cuts.forEach((c, idx) => {
    const v = at.get(idx)
    if (v !== undefined) cursor = v
    c.start = cursor
    cursor += c.count
  })
}

function fixTail(part: Part, trusted: Map<string, number>, total: number): void {
  let li = 0
  part.cuts.forEach((c, i) => {
    const key = c.marks.anchorNumber !== undefined ? String(c.marks.anchorNumber) : undefined
    if (key !== undefined && trusted.get(key) === c.start) li = i
  })
  const tail = part.cuts.slice(li)
  if (tail.length === 0) return
  const have = tail.reduce((s, c) => s + c.count, 0)
  const need = total + 1 - tail[0].start
  if (have === need || Math.abs(have - need) > 16) return
  const multi = tail.filter((c) => c.marks.restCount !== undefined || !c.restCountRead)
  const target = multi.find((c) => !c.restCountRead) ?? multi.sort((x, y) => y.count - x.count)[0]
  if (!target || target.count + need - have < 1) return
  part.notes.push(`end: counted ${have}, need ${need}: rest count ${target.count} → ${target.count + need - have}`)
  target.count += need - have
  let cursor = tail[0].start
  for (const c of tail) {
    c.start = cursor
    cursor += c.count
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const DPI = 300
const PAGE_W = Math.round((210 / 25.4) * DPI) // A4 portrait
const PAGE_H = Math.round((297 / 25.4) * DPI)
const MARGIN = 110
const LABEL_W = 170

interface Column {
  bar: number
  width: number
}

interface Placed {
  input: Buffer
  left: number
  top: number
}

async function cropBar(part: Part, page: number, x0: number, x1: number, top: number, pitch: number, P: number, above: number, below: number): Promise<{ buf: Buffer; w: number; h: number } | null> {
  const src = part.pages[page]
  const meta = await sharp(src).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  const y0 = Math.max(0, Math.round(top - pitch * above))
  const y1 = Math.min(H, Math.round(top + pitch * (4 + below)))
  const left = Math.max(0, x0)
  const width = Math.min(W, x1) - left
  if (width < 4 || y1 - y0 < 4) return null
  const k = P / pitch
  const w = Math.max(1, Math.round(width * k))
  const h = Math.max(1, Math.round((y1 - y0) * k))
  const buf = await sharp(src).extract({ left, top: y0, width, height: y1 - y0 }).resize(w, h).grayscale().png().toBuffer()
  return { buf, w, h }
}

function staffLinesSvg(x0: number, x1: number, top: number, P: number): string {
  return [0, 1, 2, 3, 4].map((k) => `<line x1="${x0}" x2="${x1}" y1="${top + k * P}" y2="${top + k * P}" stroke="black" stroke-width="${Math.max(1, P * 0.1)}"/>`).join("")
}

async function renderScore(parts: Part[], totalBars: number, title: string, opts: { P: number; rowH: number }): Promise<Buffer[]> {
  const { P, rowH } = opts
  const above = (rowH / P - 4) / 2 + 0.8 // let ink overlap neighbours a little; multiply blend keeps both
  const below = above
  // natural width of each bar: widest part, at the common pitch
  const natural = new Map<number, number>()
  for (const part of parts) {
    for (const c of part.cuts) {
      const w = ((c.x1 - c.x0) * P) / c.pitch / c.count
      for (let k = 0; k < c.count; k++) {
        natural.set(c.start + k, Math.max(natural.get(c.start + k) ?? 0, c.count > 1 ? P * 5 : w))
      }
    }
  }
  const headerW = Math.max(...parts.map((p) => (p.header ? ((p.header.x1 - p.header.x0) * P) / p.header.pitch : P * 6)))
  const usableW = PAGE_W - 2 * MARGIN - LABEL_W - headerW
  // systems: as many bars as fit, never squeezing a bar below its natural width
  const systems: Column[][] = []
  let cur: Column[] = []
  let used = 0
  for (let b = 1; b <= totalBars; b++) {
    const w = Math.max(P * 4, natural.get(b) ?? P * 5)
    if (cur.length > 0 && used + w > usableW) {
      systems.push(cur)
      cur = []
      used = 0
    }
    cur.push({ bar: b, width: w })
    used += w
  }
  if (cur.length) systems.push(cur)

  const titleH = 170
  const pages: Buffer[] = []
  const systemH = parts.length * rowH + 60
  let page: { placed: Placed[]; svg: string[] } | null = null
  let y = 0
  const flush = async (): Promise<void> => {
    if (!page) return
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${PAGE_H}">${page.svg.join("")}</svg>`
    const base = await sharp({ create: { width: PAGE_W, height: PAGE_H, channels: 3, background: "white" } })
      .composite([{ input: Buffer.from(svg), left: 0, top: 0 }])
      .png()
      .toBuffer()
    const img = await sharp(base).composite(page.placed.map((p) => ({ ...p, blend: "multiply" as const }))).png().toBuffer()
    pages.push(img)
    page = null
  }
  for (let si = 0; si < systems.length; si++) {
    const sys = systems[si]
    if (!page || y + systemH > PAGE_H - MARGIN) {
      await flush()
      page = { placed: [], svg: [] }
      y = MARGIN
      if (pages.length === 0) {
        page.svg.push(`<text x="${PAGE_W / 2}" y="${y + 70}" font-family="Georgia, serif" font-size="78" font-weight="bold" text-anchor="middle">${escapeXml(title)}</text>`)
        page.svg.push(`<text x="${PAGE_W - MARGIN}" y="${y + 130}" font-family="Georgia, serif" font-size="34" text-anchor="end">Partitur satt sammen fra stemmene (prototype)</text>`)
        y += titleH
      } else {
        page.svg.push(`<text x="${PAGE_W / 2}" y="${MARGIN - 40}" font-family="Georgia, serif" font-size="34" text-anchor="middle">${escapeXml(title)} · ${pages.length + 1}</text>`)
      }
    }
    // stretch the system to the full width
    const naturalSum = sys.reduce((s, c) => s + c.width, 0)
    const stretch = si === systems.length - 1 ? Math.min(1.25, usableW / naturalSum) : usableW / naturalSum
    const x0 = MARGIN + LABEL_W
    const musicX = x0 + headerW
    const colX: number[] = []
    let x = musicX
    for (const c of sys) {
      colX.push(x)
      x += c.width * stretch
    }
    const xEnd = x
    page.svg.push(`<text x="${musicX}" y="${y + 18}" font-family="Georgia, serif" font-size="30" font-style="italic">${sys[0].bar}</text>`)
    const sysTop = y + 30
    for (let pi = 0; pi < parts.length; pi++) {
      const part = parts[pi]
      const rowTop = sysTop + pi * rowH
      const staffTop = rowTop + (rowH - 4 * P) / 2
      page.svg.push(staffLinesSvg(x0, xEnd, staffTop, P))
      page.svg.push(`<text x="${x0 - 14}" y="${staffTop + 2.8 * P}" font-family="Helvetica, Arial, sans-serif" font-size="${si === 0 ? 24 : 26}" text-anchor="end">${escapeXml(si === 0 ? part.label : part.short)}</text>`)
      if (part.header) {
        const h = part.header
        const c = await cropBar(part, h.page, h.x0, h.x1, h.top, h.pitch, P, above, below)
        if (c) page.placed.push({ input: c.buf, left: Math.round(x0), top: Math.round(staffTop - P * above) })
      }
      for (let ci = 0; ci < sys.length; ci++) {
        const col = sys[ci]
        const colW = col.width * stretch
        const cut = part.cuts.find((c) => col.bar >= c.start && col.bar < c.start + c.count)
        if (!cut) continue // part has no such bar: leave the staff empty
        if (cut.count > 1) {
          // one bar of a multi-bar rest: draw a whole rest, number it on the first bar
          const cx = colX[ci] + colW / 2
          page.svg.push(`<rect x="${cx - P * 0.6}" y="${staffTop + P}" width="${P * 1.2}" height="${P * 0.5}" fill="black"/>`)
          continue
        }
        const c = await cropBar(part, cut.page, cut.x0, cut.x1, cut.top, cut.pitch, P, above, below)
        if (!c) continue
        // stretch up to 1.4x to line up beats; beyond that keep the bar left-aligned
        const targetW = Math.round(Math.min(colW - P * 0.3, c.w * 1.4))
        const buf = targetW > c.w ? await sharp(c.buf).resize(targetW, c.h, { fit: "fill" }).png().toBuffer() : c.w > colW ? await sharp(c.buf).resize(Math.max(1, Math.round(colW - P * 0.3)), c.h, { fit: "fill" }).png().toBuffer() : c.buf
        page.placed.push({ input: buf, left: Math.round(colX[ci] + P * 0.15), top: Math.round(staffTop - P * above) })
      }
    }
    // barlines through each instrument family, and the system's left line
    const lastTop = sysTop + (parts.length - 1) * rowH + (rowH - 4 * P) / 2
    const firstTop = sysTop + (rowH - 4 * P) / 2
    page.svg.push(`<line x1="${x0}" x2="${x0}" y1="${firstTop}" y2="${lastTop + 4 * P}" stroke="black" stroke-width="${P * 0.15}"/>`)
    for (const bx of [...colX.slice(1), xEnd]) {
      for (let pi = 0; pi < parts.length; pi++) {
        const t = sysTop + pi * rowH + (rowH - 4 * P) / 2
        const sameFamily = pi + 1 < parts.length && Math.floor(parts[pi].order / 10000) === Math.floor(parts[pi + 1].order / 10000)
        const yEnd = sameFamily ? t + rowH : t + 4 * P
        page.svg.push(`<line x1="${bx}" x2="${bx}" y1="${t}" y2="${yEnd}" stroke="black" stroke-width="${Math.max(1.5, P * 0.1)}"/>`)
      }
    }
    // small bar numbers over every bar
    sys.forEach((c, ci) => {
      if (ci > 0) page!.svg.push(`<text x="${colX[ci] + 4}" y="${y + 18}" font-family="Helvetica, Arial, sans-serif" font-size="20" fill="#555">${c.bar}</text>`)
    })
    y += systemH + 40
  }
  await flush()
  return pages
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// ---------------------------------------------------------------------------
// PDFs
// ---------------------------------------------------------------------------

const PT = 72 / 25.4

async function pagesPdf(pages: Buffer[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (const p of pages) {
    const img = await doc.embedJpg(await sharp(p).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer())
    const pg = doc.addPage([210 * PT, 297 * PT])
    pg.drawImage(img, { x: 0, y: 0, width: 210 * PT, height: 297 * PT })
  }
  return doc.save()
}

/**
 * Saddle-stitch booklet: sheets printed double-sided (flip on short edge) and
 * folded in the middle. Pages are padded with blanks to a multiple of 4.
 */
async function bookletPdf(pages: Buffer[], sheetW: number, sheetH: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const n = Math.ceil(pages.length / 4) * 4
  const imgs = await Promise.all(pages.map(async (p) => doc.embedJpg(await sharp(p).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer())))
  const half = sheetW / 2
  const place = (pg: ReturnType<typeof doc.addPage>, idx: number, left: boolean): void => {
    const img = imgs[idx]
    if (!img) return // blank pad page
    const scale = Math.min(half / img.width, sheetH / img.height)
    const w = img.width * scale
    const h = img.height * scale
    pg.drawImage(img, { x: (left ? 0 : half) + (half - w) / 2, y: (sheetH - h) / 2, width: w, height: h })
  }
  for (let s = 0; s < n / 4; s++) {
    const front = doc.addPage([sheetW, sheetH])
    place(front, n - 1 - 2 * s, true)
    place(front, 2 * s, false)
    const back = doc.addPage([sheetW, sheetH])
    place(back, 2 * s + 1, true)
    place(back, n - 2 - 2 * s, false)
  }
  return doc.save()
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const [noteSetId, outDir] = process.argv.slice(2)
  if (!noteSetId || !outDir) throw new Error("usage: main.mts <noteSetId> <outDir>")
  const cacheDir = path.join(outDir, "cache")
  const debugDir = path.join(outDir, "debug")
  await mkdir(cacheDir, { recursive: true })
  await mkdir(debugDir, { recursive: true })

  const rows = await loadRows(noteSetId)
  const titleRow = sh("psql", [
    (await readFile(path.join(import.meta.dirname, "../../.env.local"), "utf-8")).match(/^DATABASE_URL=(.+)$/m)![1].replace(/^['"]|['"]$/g, ""),
    "-At", "-c", `select title from note_sets where id = '${noteSetId}'`,
  ]).trim()
  // group pages into parts
  const byKey = new Map<string, PageRow[]>()
  for (const r of rows) {
    const i = r.instrument
    const key = `${i.name}|${i.voice ?? ""}|${i.key ?? ""}`
    byKey.set(key, [...(byKey.get(key) ?? []), r])
  }
  const parts: Part[] = []
  const report: string[] = []
  for (const [key, rs] of byKey) {
    // same voice in two clefs (Baritone B.C. / T.C.): keep the bass clef one
    let use = rs
    const clefs = new Set(rs.map((r) => r.instrument.clef).filter(Boolean))
    if (clefs.size > 1) use = rs.filter((r) => r.instrument.clef === "bass")
    const { label, short } = partLabel(use[0].instrument)
    const pages = await Promise.all(use.map((r) => fetchPage(cacheDir, r)))
    const part: Part = { label, short, order: partOrder(use[0].instrument), pages, header: null, cuts: [], notes: [] }
    const t = Date.now()
    const { analyzed } = await analyzePart(pages, debugDir, label)
    buildCuts(part, analyzed)
    console.log(`${label}: ${pages.length} page(s), ${part.cuts.length} cuts, ${Date.now() - t} ms`)
    parts.push(part)
    void key
  }

  // anchors several parts agree on: bar numbers as printed, letters at the bar most parts put them
  const votes = new Map<string, { parts: Set<number>; starts: number[] }>()
  parts.forEach((p, pi) => {
    for (const c of p.cuts) {
      const key = c.marks.anchorNumber !== undefined ? String(c.marks.anchorNumber) : c.marks.anchorLetter
      if (key === undefined) continue
      const v = votes.get(key) ?? { parts: new Set<number>(), starts: [] }
      v.parts.add(pi)
      v.starts.push(c.start)
      votes.set(key, v)
    }
  })
  const trusted = new Map<string, number>()
  for (const [key, v] of votes) {
    if (v.parts.size < 3) continue
    trusted.set(key, /^\d+$/.test(key) ? Number(key) : v.starts.sort((a, b) => a - b)[Math.floor(v.starts.length / 2)])
  }
  if ([...trusted.keys()].filter((k) => /^\d+$/.test(k)).length >= 2) {
    for (const k of [...trusted.keys()]) if (!/^\d+$/.test(k)) trusted.delete(k)
  }
  console.log("trusted anchors:", [...trusted].map(([k, v]) => `${k}=${v}`).join(" "))
  for (const p of parts) applyAnchors(p, trusted)

  // every part ends on the same bar: fix a misread rest count after the last anchor
  const provisional = parts.map((p) => {
    const l = p.cuts[p.cuts.length - 1]
    return l ? l.start + l.count - 1 : 0
  }).sort((a, b) => a - b)
  const median = provisional[Math.floor(provisional.length / 2)]
  for (const p of parts) fixTail(p, trusted, median)

  const totals = parts.map((p) => {
    const last = p.cuts[p.cuts.length - 1]
    return last ? last.start + last.count - 1 : 0
  })
  const sorted = [...totals].sort((a, b) => a - b)
  const totalBars = sorted[Math.floor(sorted.length / 2)]
  // a part far off the median is a wrong grouping or a non-standard staff: leave it out
  const kept: Part[] = []
  parts.forEach((p, i) => {
    const anchors = p.cuts.filter((c) => c.marks.anchorNumber !== undefined || c.marks.anchorLetter).map((c) => c.marks.anchorNumber ?? c.marks.anchorLetter)
    const unread = p.cuts.filter((c) => !c.restCountRead).length
    const ok = Math.abs(totals[i] - totalBars) <= Math.max(2, totalBars * 0.05)
    report.push(`${ok ? "OK  " : "SKIP"} ${p.label.padEnd(24)} bars=${String(totals[i]).padStart(4)} (median ${totalBars})  anchors=[${anchors.join(",")}]${unread ? `  unread-rest-counts=${unread}` : ""}${p.notes.length ? "\n       " + p.notes.join("\n       ") : ""}`)
    if (ok) kept.push(p)
  })
  kept.sort((a, b) => a.order - b.order)
  await writeFile(path.join(outDir, "report.txt"), report.join("\n") + "\n")
  console.log(report.join("\n"))

  // row height so all kept parts fit one system on an A4 page
  const usableH = PAGE_H - 2 * MARGIN - 170 - 60
  const rowH = Math.floor(usableH / kept.length)
  const P = Math.max(8, Math.floor((rowH * 0.42) / 4))
  console.log(`layout: ${kept.length} parts, row ${rowH}px, staff space ${P}px (${((P * 4) / DPI * 25.4).toFixed(1)} mm staff height on A4)`)
  const pages = await renderScore(kept, totalBars, titleRow || noteSetId, { P, rowH })
  for (let i = 0; i < pages.length; i++) await writeFile(path.join(outDir, `page-${i + 1}.png`), pages[i])
  await writeFile(path.join(outDir, "score-pages.pdf"), await pagesPdf(pages))
  await writeFile(path.join(outDir, "booklet-A3.pdf"), await bookletPdf(pages, 420 * PT, 297 * PT))
  await writeFile(path.join(outDir, "booklet-A4.pdf"), await bookletPdf(pages, 297 * PT, 210 * PT))
  console.log(`${pages.length} score pages written to ${outDir}`)
}

await main()
