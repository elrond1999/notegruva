/**
 * How much pencil a page carries (docs/spec.md, *Dedupe*: **Copies with
 * pencil marks lose canonical**). Players write on their parts in pencil:
 * fingerings, breath marks, circled bars. Graphite scans as a light grey,
 * while printed ink scans near black, and the grey edge of printed ink
 * always lies right beside a black core. So pencil is grey ink with no
 * black ink near it, and a pencil mark is a run of such pixels long enough
 * to be a stroke, not a speck of dust.
 *
 * Pure: works on single-channel grayscale pixels. Measured on the raw page
 * (the `raw` blob, before cleaning), since cleaning may whiten light grey.
 */
import { getImageOps, type ImageOps } from "./ops.js"

/** Pages are measured at this width, so the measure does not depend on
 *  the scan's resolution. */
export const PENCIL_ANALYSIS_WIDTH = 1700

/** Darker than this is printed ink. */
const DARK_MAX = 110
/** Grey in this band, with no printed ink near it, may be pencil. Lighter
 *  is paper, show-through from the back side, or scanner noise. */
const GREY_MIN = 120
const GREY_MAX = 205
/** Printed ink within this many pixels makes a grey pixel the edge of print. */
const PRINT_CLEARANCE = 3
/** Grey pixels this close belong to one stroke (a pencil line breaks up). */
const STROKE_GAP = 2
/** A stroke spans at least this many pixels and holds at least this many. */
const STROKE_MIN_SPAN = 12
const STROKE_MIN_PIXELS = 15
/** The outer share of each side is left out: scanner edges and shadows. */
const BORDER_SHARE = 0.03

/** Summed-area table of a 0/1 mask, (w + 1) x (h + 1). */
function integral(mask: Uint8Array, w: number, h: number): Uint32Array {
  const s = new Uint32Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x]
      s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row
    }
  }
  return s
}

function countAround(s: Uint32Array, w: number, h: number, x: number, y: number, r: number): number {
  const x0 = Math.max(0, x - r)
  const y0 = Math.max(0, y - r)
  const x1 = Math.min(w, x + r + 1)
  const y1 = Math.min(h, y + r + 1)
  return s[y1 * (w + 1) + x1] - s[y0 * (w + 1) + x1] - s[y1 * (w + 1) + x0] + s[y0 * (w + 1) + x0]
}

/**
 * The pixels in pencil strokes on a page: 0 on a clean page (a few dozen
 * from noise at most), hundreds or thousands on a page written on. Compare
 * two copies of one page measured the same way, at `PENCIL_ANALYSIS_WIDTH`.
 */
export function pencilStrokePixels(gray: Uint8Array, width: number, height: number): number {
  const dark = new Uint8Array(width * height)
  for (let i = 0; i < dark.length; i++) dark[i] = gray[i] < DARK_MAX ? 1 : 0
  const darkSum = integral(dark, width, height)

  const bx = Math.round(width * BORDER_SHARE)
  const by = Math.round(height * BORDER_SHARE)
  const grey = new Uint8Array(width * height)
  for (let y = by; y < height - by; y++) {
    for (let x = bx; x < width - bx; x++) {
      const i = y * width + x
      const g = gray[i]
      if (g >= GREY_MIN && g <= GREY_MAX && countAround(darkSum, width, height, x, y, PRINT_CLEARANCE) === 0) {
        grey[i] = 1
      }
    }
  }

  const seen = new Uint8Array(width * height)
  const stack: number[] = []
  let total = 0
  for (let start = 0; start < grey.length; start++) {
    if (!grey[start] || seen[start]) continue
    let size = 0
    let x0 = width
    let x1 = 0
    let y0 = height
    let y1 = 0
    seen[start] = 1
    stack.push(start)
    while (stack.length > 0) {
      const p = stack.pop()!
      const px = p % width
      const py = (p - px) / width
      size++
      if (px < x0) x0 = px
      if (px > x1) x1 = px
      if (py < y0) y0 = py
      if (py > y1) y1 = py
      for (let dy = -STROKE_GAP; dy <= STROKE_GAP; dy++) {
        const qy = py + dy
        if (qy < 0 || qy >= height) continue
        for (let dx = -STROKE_GAP; dx <= STROKE_GAP; dx++) {
          const qx = px + dx
          if (qx < 0 || qx >= width) continue
          const q = qy * width + qx
          if (grey[q] && !seen[q]) {
            seen[q] = 1
            stack.push(q)
          }
        }
      }
    }
    if (Math.max(x1 - x0, y1 - y0) >= STROKE_MIN_SPAN && size >= STROKE_MIN_PIXELS) total += size
  }
  return total
}

/** `pencilStrokePixels` of an encoded image, scaled to `PENCIL_ANALYSIS_WIDTH`. */
export async function measurePencil(buf: Buffer, ops: ImageOps = getImageOps()): Promise<number> {
  const { width, height } = await ops.metadata(buf)
  if (width === 0 || height === 0) return 0
  const h = Math.max(1, Math.round((height * PENCIL_ANALYSIS_WIDTH) / width))
  const raw = await ops.grayscaleRaw(buf, PENCIL_ANALYSIS_WIDTH, h)
  return pencilStrokePixels(raw.data, raw.width, raw.height)
}
