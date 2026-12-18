import { correctPerspective } from "./perspective.js"
import sharp from "sharp"
import type { CropBox } from "./types.js"

// At the 800 px analysis width, adjacent 24 px strips typically differ
// by less than two rows. A wider search risks jumping to the next staff line.
export const ANALYSIS_WIDTH = 800
const STEP = 24
const RANGE = 3

/** Vertical ink profile with slow changes (shadows and stems) suppressed. */
function profile(gray: Uint8Array, w: number, x: number, top: number, bottom: number) {
  const rows = new Float64Array(bottom - top)
  for (let y = top; y < bottom; y++) {
    for (let i = y * w + x; i < y * w + x + STEP; i++) {
      rows[y - top] += Math.min(80, 255 - gray[i]) / STEP
    }
  }
  return rows.map((v, i) => v - ((rows[i - 2] ?? v) + (rows[i + 2] ?? v)) / 2)
}

/** Normalized cross-correlation, with a subpixel peak estimate. */
function displacement(a: Float64Array, b: Float64Array) {
  const scores = []
  for (let shift = -RANGE; shift <= RANGE; shift++) {
    let aa = 0, bb = 0, ab = 0
    for (let i = RANGE; i < a.length - RANGE; i++) {
      const v = b[i + shift]
      aa += a[i] ** 2
      bb += v ** 2
      ab += a[i] * v
    }
    scores.push(ab / Math.max(1, Math.sqrt(aa * bb)))
  }
  const peak = Math.max(...scores)
  const k = scores.indexOf(peak)
  if (peak < 0.48 || k === 0 || k === scores.length - 1) return null
  const left = scores[k - 1], right = scores[k + 1]
  return k - RANGE + (right - left) / (2 * (2 * peak - left - right) + 1e-8)
}

// Fit change in line height across the page. Integrating the linear fit
// gives a smooth parabola instead of introducing kinks at strip boundaries.
function fitBand(gray: Uint8Array, w: number, h: number, center: number) {
  const top = Math.round((center - 0.125) * h)
  const bottom = Math.round((center + 0.125) * h)
  let prev = profile(gray, w, w / 2 - 13 * STEP, top, bottom)
  const points = []
  for (let x = -12; x <= 12; x++) {
    const next = profile(gray, w, w / 2 + x * STEP, top, bottom)
    const dy = displacement(prev, next)
    if (dy !== null) points.push({ x, dy })
    prev = next
  }
  if (points.length < 15) return null
  const mx = points.reduce((sum, p) => sum + p.x, 0) / points.length
  const my = points.reduce((sum, p) => sum + p.dy, 0) / points.length
  const slope = points.reduce((sum, p) => sum + (p.x - mx) * (p.dy - my), 0)
    / points.reduce((sum, p) => sum + (p.x - mx) ** 2, 0)
  const intercept = my - mx * slope
  const error = points.reduce((sum, p) => sum + Math.abs(p.dy - intercept - slope * p.x), 0)
  if (error / points.length > 0.36 || Math.abs(slope) > 0.16) return null
  return (x: number) => x * (intercept + slope * x / 2)
}

/** On a faint scan, at most this share of the ink is dark (below 70). */
const FAINT_DARK_SHARE = 0.08

/**
 * Shrunk to the analysis width, the thin black lines of a high-resolution
 * scanner page average out to grey, so a crisp page can pass the faint test in
 * `scanCorrection`. Count the dark ink at full size too, over the same middle
 * of the page. On the private fixtures (2026-12-18) five crisp scanner pages,
 * 3268 to 5098 px wide, passed at 800 px with 36 to 62 % of their ink dark at
 * full size; the faint path then kept a strip of the neighbouring page that
 * the usual bleed trim removes.
 */
export async function faintAtFullSize(input: string | Buffer, width: number, height: number): Promise<boolean> {
  if (width <= ANALYSIS_WIDTH) return true
  const top = Math.floor(height * 0.14), bottom = Math.floor(height * 0.89)
  const left = Math.floor(width * 0.1)
  const data = await sharp(input)
    .extract({ left, top, width: width - 2 * left, height: bottom - top })
    .grayscale().raw().toBuffer()
  let dark = 0, ink = 0
  for (const v of data) {
    if (v < 70) dark++
    if (v < 200) ink++
  }
  return ink > 0 && dark <= ink * FAINT_DARK_SHARE
}

/** Restrict to faint scans on white paper, with repeated horizontal structure. */
export function scanCorrection(gray: Uint8Array, w: number, h: number) {
  if (w !== ANALYSIS_WIDTH || h < 600 || h > 1600) return null
  let dark = 0, ink = 0, paper = 0
  const start = Math.floor(h * 0.14), end = Math.floor(h * 0.89)
  for (let y = start; y < end; y++) {
    for (let x = 80; x < w - 80; x++) {
      const v = gray[y * w + x]
      if (v < 70) dark++
      if (v < 200) ink++
      if (v >= 248) paper++
    }
  }
  const area = (end - start) * (w - 160)
  if (paper < area * 0.7 || ink < area * 0.008 || dark > ink * FAINT_DARK_SHARE) return null

  const bands = [0.25, 0.5, 0.75].map(y => fitBand(gray, w, h, y))
  if (bands.filter(Boolean).length < 2) return null
  // Correlation alone also accepts ruled paper. Look for a repeated
  // five-line rhythm in a narrow strip, where curvature is negligible.
  // A stem or a barline can obscure the pattern in any single strip.
  if (![0.3, 0.5, 0.7].some(pos => hasStaves(gray, w, pos * w - STEP / 2, start, end))) return null
  return bands
}

function hasStaves(gray: Uint8Array, w: number, x: number, start: number, end: number) {
  const middle = profile(gray, w, x, start, end)
  const peaks: number[] = []
  for (let y = 1; y < middle.length - 1; y++) {
    if (middle[y] > 12 && middle[y] >= middle[y - 1] && middle[y] > middle[y + 1]) peaks.push(y)
  }
  let systems = 0
  for (let i = 0; i + 4 < peaks.length; i++) {
    const pitch = (peaks[i + 4] - peaks[i]) / 4
    if (pitch < 3 || pitch > 16) continue
    if ([1, 2, 3].every(j => Math.abs(peaks[i + j] - peaks[i] - j * pitch) <= 1)
      && (i + 5 === peaks.length || peaks[i + 5] - peaks[i + 4] > 1.5 * pitch)) {
      systems++
      i += 4
    }
  }
  return systems >= 2
}

type Bands = NonNullable<ReturnType<typeof scanCorrection>>

/** Trim scanner borders only at a gap after a dense border. Never cut at the
 * first dark column: faint staff lines can run past the detected content. */
export function scanCrop(gray: Uint8Array, w: number, h: number): CropBox {
  function margin(length: number, span: number, pixel: (i: number, j: number) => number) {
    // A scanner border is dense and continuous. A lone mark, however
    // close to the edge, must not be mistaken for the edge of the paper.
    let border = 0
    for (let i = 0; i < length * 0.05; i++) {
      let ink = 0, dark = 0
      for (let j = Math.ceil(span * 0.04); j < span * 0.96; j++) {
        const value = pixel(i, j)
        if (value < 230) ink++
        if (value < 120) dark++
      }
      if (dark >= span * 0.12 || (border > 0 && ink >= span * 0.05)) border = i + 1
      else if (i - border >= 3) return border
    }
    return 0
  }
  const left = margin(w, h, (x, y) => gray[y * w + x])
  const right = margin(w, h, (x, y) => gray[y * w + w - 1 - x])
  const top = margin(h, w, (y, x) => gray[y * w + x])
  const bottom = margin(h, w, (y, x) => gray[(h - 1 - y) * w + x])
  return { left, top, width: w - left - right, height: h - top - bottom }
}

// A curved edge can leave a short shadow inside the rectangular crop.
// Follow only shadows touching a detected edge and fading to paper.
// Stop at the first white pixel and keep any stroke continuing inward.
function clearShadow(pixels: Buffer, start: number, step: number, limit: number) {
  let n = 0
  let lightest = pixels[start]
  let rises = 0
  while (n < limit && pixels[start + n * step] < 248) {
    const value = pixels[start + n * step]
    if (value < lightest - 24) return // ink darkening again, not a fading edge
    if (value >= lightest + 5) rises++
    lightest = Math.max(lightest, value)
    n++
  }
  // Require a gradient inside the shadow itself. A pencil stroke can
  // end abruptly at white paper, so that final jump must not count.
  if (n === limit || rises < 2 || lightest - pixels[start] < 32) return
  for (let i = 0; i < n; i++) pixels[start + i * step] = 255
}

/** Resample only vertically. Taper to zero at the edges to retain marginal
 * markings. Missing or inconsistent estimates leave geometry unchanged. */
export async function enhanceScan(input: string | Buffer, bands: Bands, crop: CropBox, w: number, h: number) {
  const { data, info } = await sharp(input).flatten({ background: "white" })
    .grayscale().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const scale = height / h
  const offsets = bands.map(band => Float32Array.from({ length: width }, (_, x) => {
    const t = Math.max(-14, Math.min(14, (x / width - 0.5) * w / STEP))
    return (band?.(t) ?? 0) * scale
  }))
  const output = Buffer.allocUnsafe(width * height)
  for (let y = 0; y < height; y++) {
    // Keep the first and last staves under correction, tapering only
    // across the header and footer rather than the entire outer quarters.
    const t = y / height
    const pos = t < 0.125 ? t * 8 : t > 0.875 ? 4 - (1 - t) * 8 : Math.max(1, Math.min(3, t * 4))
    const segment = Math.floor(pos)
    const fraction = pos - segment
    const upper = offsets[segment - 1]
    const lower = offsets[segment]
    for (let x = 0; x < width; x++) {
      const a = upper?.[x] ?? 0
      const b = lower?.[x] ?? 0
      const source = Math.min(height - 1, Math.max(0, y + a + (b - a) * fraction))
      const row = Math.floor(source)
      const i = row * width + x
      output[y * width + x] = Math.round(data[i] + ((data[i + width] ?? data[i]) - data[i]) * (source - row))
    }
  }
  const left = Math.floor(crop.left * width / w), top = Math.floor(crop.top * scale)
  const right = Math.ceil((crop.left + crop.width) * width / w)
  const bottom = Math.min(height, Math.ceil((crop.top + crop.height) * scale))
  const limit = Math.round(width * 0.01)
  // Horizontal compression can pull the discarded scanner edges back
  // inside the crop. Give both the staff detector and sampler white paper
  // outside the retained columns, including interpolation neighbours.
  for (let x = left; x < right; x++) {
    if (top > 0) clearShadow(output, top * width + x, width, limit)
    if (bottom < height) clearShadow(output, (bottom - 1) * width + x, -width, limit)
  }
  for (let y = 0; y < height; y++) {
    const start = y * width
    if (left > 0) clearShadow(output, start + left, 1, limit)
    if (right < width) clearShadow(output, start + right - 1, -1, limit)
    if (left > 0) output.fill(255, start, start + left)
    if (right < width) output.fill(255, start + right, start + width)
  }
  await correctPerspective(output, width, height)
  return sharp(output, { raw: { width, height, channels: 1 } })
    .extract({
      left, top,
      width: right - left,
      height: bottom - top,
    })
    .sharpen({ sigma: 1.5, m1: 0.7, m2: 0.7 })
    // Map paper (251) to white and mid-gray ink (~155) to black.
    .linear(2.65, 255 - 251 * 2.65)
    .toColourspace("b-w").png().toBuffer()
}
