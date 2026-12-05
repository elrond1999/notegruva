/**
 * Spike (director score): read the printed numbers that tell us which bar is
 * which. Two kinds matter:
 *  - the count over a multi-bar rest ("3" = three bars of rest)
 *  - a boxed bar number or rehearsal letter at the start of a bar ("11", "B")
 * OCR runs on the band above each staff, cropped from the full-res page.
 */
import sharp from "sharp"
import { detectWithPaddle } from "../../../../packages/ocr/src/paddle.ts"
import { findEnclosedGlyphCandidates } from "../../../../packages/image/src/enclosed-glyphs.ts"
import type { Gray, PageLayout, Staff } from "./detect.mts"

export interface BarMarks {
  /** Bars covered by a multi-bar rest, when the count could be read. */
  restCount?: number
  /** A boxed bar number printed at the start of this bar. */
  anchorNumber?: number
  /** A boxed or circled rehearsal letter at the start of this bar. */
  anchorLetter?: string
}

const INK = 170

function ink(g: Gray, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= g.w || y >= g.h) return false
  return g.data[y * g.w + x] < INK
}

/** True when a vertical frame stroke sits left and right of the text box (analysis px). */
function isFramed(g: Gray, x0: number, x1: number, y0: number, y1: number): boolean {
  const h = y1 - y0
  const pad = Math.max(4, Math.round(h * 0.6))
  const side = (from: number, to: number): boolean => {
    for (let x = from; x !== to; x += from < to ? 1 : -1) {
      let run = 0
      let best = 0
      for (let y = Math.round(y0 - h * 0.3); y <= Math.round(y1 + h * 0.3); y++) {
        if (ink(g, x, y)) {
          run++
          if (run > best) best = run
        } else run = 0
      }
      if (best >= h * 0.85) return true
    }
    return false
  }
  return side(Math.round(x0) - 1, Math.round(x0) - pad) && side(Math.round(x1) + 1, Math.round(x1) + pad)
}

async function ocrCrop(src: Buffer, inv: number, x0: number, y0: number, x1: number, y1: number): Promise<string[]> {
  const meta = await sharp(src).metadata()
  const left = Math.max(0, Math.round(x0 * inv))
  const top = Math.max(0, Math.round(y0 * inv))
  const width = Math.min((meta.width ?? 0) - left, Math.round((x1 - x0) * inv))
  const height = Math.min((meta.height ?? 0) - top, Math.round((y1 - y0) * inv))
  if (width < 6 || height < 6) return []
  const png = await sharp(src)
    .extract({ left, top, width, height })
    .extend({ top: 20, bottom: 20, left: 20, right: 20, background: "white" })
    .resize({ width: (width + 40) * 2 })
    .png()
    .toBuffer()
  return (await detectWithPaddle(png)).map((l) => l.text.trim()).filter(Boolean)
}

/** For one page: marks per staff, per bar (same indexing as layout.staves[i].bars[j]). */
export async function readMarks(src: Buffer, layout: PageLayout, gray: Gray): Promise<BarMarks[][]> {
  const inv = 1 / layout.scale
  const out: BarMarks[][] = layout.staves.map((s) => s.bars.map(() => ({})))

  // 1. the count over each multi-bar rest: OCR just the space above the rest
  for (let si = 0; si < layout.staves.length; si++) {
    const s = layout.staves[si]
    for (let bi = 0; bi < s.bars.length; bi++) {
      const b = s.bars[bi]
      if (!b.multiRest) continue
      const texts = await ocrCrop(src, inv, b.left + s.pitch, s.top - s.pitch * 3.5, b.right - s.pitch * 0.5, s.top - s.pitch * 0.1)
      for (const t of texts) {
        const d = t.replace(/[^0-9]/g, "")
        if (/^\d{1,3}$/.test(d) && t.replace(/[^0-9A-Za-z]/g, "").length === d.length) {
          out[si][bi].restCount = parseInt(d, 10)
          break
        }
      }
    }
  }

  // 2. boxed bar numbers and rehearsal letters: find frames, OCR their inside
  const cands = findEnclosedGlyphCandidates(gray.data, gray.w, gray.h).slice(0, 120)
  for (const c of cands) {
    // the staff the frame belongs to: the first staff below it
    const si = layout.staves.findIndex((s) => c.top + c.height <= s.top + s.pitch && c.top + c.height >= s.top - s.pitch * 7)
    if (si < 0) continue
    const staff = layout.staves[si]
    const ix = c.width * 0.14
    const iy = c.height * 0.14
    const texts = await ocrCrop(src, inv, c.left + ix, c.top + iy, c.left + c.width - ix, c.top + c.height - iy)
    const t = (texts[0] ?? "").replace(/[\s|[\]()]/g, "")
    const bj = nearestBarStart(staff, c.left)
    if (bj < 0) continue
    if (/^\d{1,3}$/.test(t)) {
      const n = parseInt(t, 10)
      if (n >= 2) out[si][bj].anchorNumber = n
    } else if (/^[A-Z]$/.test(t)) {
      out[si][bj].anchorLetter = t
    }
  }
  void isFramed
  return out
}

/** The bar whose start is closest to x (a box sits over the barline that starts its bar). */
function nearestBarStart(staff: Staff, x: number): number {
  let best = -1
  let dist = Infinity
  staff.bars.forEach((b, i) => {
    const d = Math.abs(b.left - x)
    if (d < dist) {
      dist = d
      best = i
    }
  })
  return dist < staff.pitch * 6 ? best : -1
}
