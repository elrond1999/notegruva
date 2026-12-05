/**
 * Detect photographic regions on a page and produce a buffer with those
 * regions painted white, so OCR engines don't pick up text-shaped artifacts
 * inside the photos (handwriting on document seals, faces misread as glyphs,
 * captions baked into stock images, etc.).
 *
 * Strategy: downscale → build per-pixel saturation mask → tile the page
 * into a coarse cell grid and mark cells whose saturated-pixel fraction
 * exceeds a threshold → run 4-connected component labeling on the cell grid
 * → keep only components whose bounding box is large and densely saturated.
 *
 * Why coarse cells and not pixel-level connected components? Photos have
 * lots of internal high-luminance pixels (skin tones, highlights, paper
 * showing through) that punch holes in the per-pixel saturation mask and
 * fragment a single photo into hundreds of disjoint specks. Cell-level
 * density collapses that noise into one bit per tile.
 *
 * Why a density filter on the bounding box? Colored text (e.g. a red
 * "JANITSJAR" subtitle) can fill a row of cells when the cell density
 * threshold is permissive, but inside the resulting bounding box only the
 * letterform strokes carry color — most pixels are white paper. The fill-
 * density check rejects these false positives without rejecting real photos.
 */

import { getImageOps } from "./ops.js"

export interface PhotoRegion {
  /** Left edge in original-image pixel coordinates. */
  x: number
  /** Top edge in original-image pixel coordinates. */
  y: number
  /** Width in original-image pixels. */
  width: number
  /** Height in original-image pixels. */
  height: number
}

export interface PhotoDetectionResult {
  regions: PhotoRegion[]
  /** Sum of region areas / total page area, in [0, 1]. */
  coverage: number
  pageWidth: number
  pageHeight: number
}

/** Width to which the page is downscaled for the saturation analysis. */
const ANALYSIS_WIDTH = 600

/**
 * Per-channel max−min above which a pixel is considered "colored".
 * Pure ink (low saturation) and clean paper (low saturation) sit well below
 * this; even washed-out scanned photos clear it comfortably.
 *
 * We only flag color-saturated pixels — adding a mid-gray check to catch
 * grayscale photos sounded promising but ends up bridging photos through
 * page edges and dark serif text, swallowing the page's title.
 */
const SATURATION_THRESHOLD = 22

/**
 * Coarse grid cell size (analysis pixels). The page is partitioned into
 * non-overlapping cells; each cell's "saturated-pixel fraction" is measured
 * and cells over the density threshold are treated as parts of a photo.
 * This sidesteps the fragmentation problem you get with pixel-level
 * connected components: a single photo's saturation mask is dotted with
 * white holes (skin tones, highlights) that break per-pixel connectivity.
 */
const CELL_SIZE = 14

/** Minimum saturated-pixel fraction inside a cell to treat it as a photo cell. */
const CELL_DENSITY_THRESHOLD = 0.15

/** Minimum bbox area as a fraction of the analysis-resolution page. Below
 *  this, the region is too small to be a real photo (likely a stamp, logo
 *  fragment, or stray colored speckle). */
const MIN_REGION_AREA_FRAC = 0.004

/**
 * Minimum fill density inside a candidate bbox: fraction of pixels in the
 * box that were marked as saturated by the original mask. Real photos are
 * densely colored; colored text reads as a thin smear against a white
 * background and falls well below this even after coarse-grid clustering.
 */
const MIN_FILL_DENSITY = 0.18

/** Padding (analysis pixels) added to each region before mapping back to
 *  full resolution. Catches anti-aliased pixels at the photo border. */
const REGION_PAD = 4

interface BBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * 4-connected connected-component labeling on a binary cell grid.
 * Returns one bounding box per component (in cell coordinates).
 */
function cellBoundingBoxes(cells: Uint8Array, gw: number, gh: number): BBox[] {
  const visited = new Uint8Array(gw * gh)
  const stack: number[] = []
  const boxes: BBox[] = []

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const start = y * gw + x
      if (cells[start] !== 1 || visited[start]) continue

      visited[start] = 1
      stack.push(start)

      const box: BBox = { minX: x, minY: y, maxX: x, maxY: y }
      while (stack.length > 0) {
        const idx = stack.pop()!
        const cx = idx % gw
        const cy = (idx - cx) / gw
        if (cx < box.minX) box.minX = cx
        if (cx > box.maxX) box.maxX = cx
        if (cy < box.minY) box.minY = cy
        if (cy > box.maxY) box.maxY = cy

        if (cx > 0) {
          const ni = idx - 1
          if (cells[ni] === 1 && !visited[ni]) {
            visited[ni] = 1
            stack.push(ni)
          }
        }
        if (cx + 1 < gw) {
          const ni = idx + 1
          if (cells[ni] === 1 && !visited[ni]) {
            visited[ni] = 1
            stack.push(ni)
          }
        }
        if (cy > 0) {
          const ni = idx - gw
          if (cells[ni] === 1 && !visited[ni]) {
            visited[ni] = 1
            stack.push(ni)
          }
        }
        if (cy + 1 < gh) {
          const ni = idx + gw
          if (cells[ni] === 1 && !visited[ni]) {
            visited[ni] = 1
            stack.push(ni)
          }
        }
      }
      boxes.push(box)
    }
  }

  return boxes
}

/** Count saturated pixels inside a pixel-coordinate box. */
function countSaturated(mask: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0
  for (let y = y0; y <= y1; y++) {
    const rowStart = y * w
    for (let x = x0; x <= x1; x++) {
      if (mask[rowStart + x]) n++
    }
  }
  return n
}

/**
 * Detect photographic regions in an image. Operates entirely on a downscaled
 * copy for speed; results are mapped back to the original image's pixel
 * coordinates before returning.
 */
export async function detectPhotoRegions(
  input: Buffer,
): Promise<PhotoDetectionResult> {
  const ops = getImageOps()
  const meta = await ops.metadata(input)
  const origW = meta.width
  const origH = meta.height
  if (origW === 0 || origH === 0) {
    return { regions: [], coverage: 0, pageWidth: origW, pageHeight: origH }
  }

  const scale = Math.min(1, ANALYSIS_WIDTH / origW)
  const w = Math.max(1, Math.round(origW * scale))
  const h = Math.max(1, Math.round(origH * scale))

  const { data, channels } = await ops.rgbRaw(input, w, h)

  // Grayscale scans have nothing to flag — every pixel has zero saturation.
  if (channels < 3) {
    return { regions: [], coverage: 0, pageWidth: origW, pageHeight: origH }
  }

  const total = w * h
  const photoMask = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    const off = i * channels
    const r = data[off]
    const g = data[off + 1]
    const b = data[off + 2]
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (max - min >= SATURATION_THRESHOLD) photoMask[i] = 1
  }

  // Build coarse cell grid: each cell is a "photo cell" if a sufficient
  // fraction of its pixels are saturated. This collapses the per-photo
  // saturation noise (white skin tones, highlights) into a single bit.
  const gw = Math.ceil(w / CELL_SIZE)
  const gh = Math.ceil(h / CELL_SIZE)
  const cells = new Uint8Array(gw * gh)
  for (let cy = 0; cy < gh; cy++) {
    const y0 = cy * CELL_SIZE
    const y1 = Math.min(h, y0 + CELL_SIZE)
    for (let cx = 0; cx < gw; cx++) {
      const x0 = cx * CELL_SIZE
      const x1 = Math.min(w, x0 + CELL_SIZE)
      let count = 0
      for (let y = y0; y < y1; y++) {
        const rowStart = y * w
        for (let x = x0; x < x1; x++) {
          if (photoMask[rowStart + x]) count++
        }
      }
      const cellArea = (y1 - y0) * (x1 - x0)
      if (count / cellArea >= CELL_DENSITY_THRESHOLD) {
        cells[cy * gw + cx] = 1
      }
    }
  }

  const cellBoxes = cellBoundingBoxes(cells, gw, gh)
  const minArea = total * MIN_REGION_AREA_FRAC
  const invScale = 1 / scale
  const regions: PhotoRegion[] = []

  for (const box of cellBoxes) {
    // Convert cell-grid box back to pixel coordinates (clamp at image edges).
    const px0 = box.minX * CELL_SIZE
    const py0 = box.minY * CELL_SIZE
    const px1 = Math.min(w - 1, (box.maxX + 1) * CELL_SIZE - 1)
    const py1 = Math.min(h - 1, (box.maxY + 1) * CELL_SIZE - 1)
    const bw = px1 - px0 + 1
    const bh = py1 - py0 + 1
    if (bw * bh < minArea) continue

    // Density sanity check on the original pixel mask: rejects components
    // that happened to span across colored text with white space.
    const filled = countSaturated(photoMask, w, px0, py0, px1, py1)
    if (filled / (bw * bh) < MIN_FILL_DENSITY) continue

    const x = Math.max(0, Math.round((px0 - REGION_PAD) * invScale))
    const y = Math.max(0, Math.round((py0 - REGION_PAD) * invScale))
    const right = Math.min(origW, Math.round((px1 + 1 + REGION_PAD) * invScale))
    const bottom = Math.min(origH, Math.round((py1 + 1 + REGION_PAD) * invScale))
    regions.push({ x, y, width: right - x, height: bottom - y })
  }

  const totalRegionArea = regions.reduce((sum, r) => sum + r.width * r.height, 0)
  const coverage = origW * origH > 0 ? totalRegionArea / (origW * origH) : 0

  return { regions, coverage, pageWidth: origW, pageHeight: origH }
}

/**
 * Paint each detected photo region with solid white so downstream OCR sees
 * a clean page with only typeset text. Returns a fresh PNG buffer; if no
 * regions are passed, returns the original buffer unchanged.
 */
export async function maskPhotoRegions(
  input: Buffer,
  regions: PhotoRegion[],
): Promise<Buffer> {
  if (regions.length === 0) return input
  const ops = getImageOps()
  const meta = await ops.metadata(input)
  const w = meta.width
  const h = meta.height
  if (w === 0 || h === 0) return input

  const rects = regions
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="white"/>`)
    .join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${rects}</svg>`

  return ops.composite(input, [{ input: Buffer.from(svg), top: 0, left: 0 }])
}
