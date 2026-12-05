/**
 * Normalized cross-correlation (NCC) template matching on grayscale Uint8Array buffers.
 * Follows the same pixel-level conventions as pixels.ts.
 */
import { getImageOps } from "./ops.js"

interface MatchResult {
  x: number
  y: number
  score: number
}

/**
 * Compute normalized cross-correlation between a template and an image region.
 * Both image and template are single-channel grayscale Uint8Array buffers.
 * Returns -1..1 where 1 = perfect match.
 */
function ncc(
  image: Uint8Array,
  imgWidth: number,
  template: Uint8Array,
  tplWidth: number,
  tplHeight: number,
  ox: number,
  oy: number,
): number {
  let sumIT = 0
  let sumII = 0
  let sumTT = 0
  let meanI = 0
  let meanT = 0
  const n = tplWidth * tplHeight

  // Compute means
  for (let ty = 0; ty < tplHeight; ty++) {
    const imgRow = (oy + ty) * imgWidth
    const tplRow = ty * tplWidth
    for (let tx = 0; tx < tplWidth; tx++) {
      meanI += image[imgRow + ox + tx]
      meanT += template[tplRow + tx]
    }
  }
  meanI /= n
  meanT /= n

  // Compute NCC
  for (let ty = 0; ty < tplHeight; ty++) {
    const imgRow = (oy + ty) * imgWidth
    const tplRow = ty * tplWidth
    for (let tx = 0; tx < tplWidth; tx++) {
      const di = image[imgRow + ox + tx] - meanI
      const dt = template[tplRow + tx] - meanT
      sumIT += di * dt
      sumII += di * di
      sumTT += dt * dt
    }
  }

  const denom = Math.sqrt(sumII * sumTT)
  return denom === 0 ? 0 : sumIT / denom
}

/**
 * Slide template across a region of interest, return best match position and score.
 * Uses a coarse-then-fine strategy: step=2 first pass, step=1 refinement.
 */
export function matchTemplateInROI(
  image: Uint8Array,
  imgWidth: number,
  imgHeight: number,
  template: Uint8Array,
  tplWidth: number,
  tplHeight: number,
  roiX: number,
  roiY: number,
  roiWidth: number,
  roiHeight: number,
): MatchResult {
  const maxX = Math.min(roiX + roiWidth - tplWidth, imgWidth - tplWidth)
  const maxY = Math.min(roiY + roiHeight - tplHeight, imgHeight - tplHeight)

  if (maxX < roiX || maxY < roiY) {
    return { x: roiX, y: roiY, score: 0 }
  }

  // Coarse pass (step=2)
  let bestX = roiX
  let bestY = roiY
  let bestScore = -1

  for (let y = roiY; y <= maxY; y += 2) {
    for (let x = roiX; x <= maxX; x += 2) {
      const score = ncc(image, imgWidth, template, tplWidth, tplHeight, x, y)
      if (score > bestScore) {
        bestScore = score
        bestX = x
        bestY = y
      }
    }
  }

  // Fine pass (step=1 around best coarse location)
  const fineStartX = Math.max(roiX, bestX - 2)
  const fineStartY = Math.max(roiY, bestY - 2)
  const fineEndX = Math.min(maxX, bestX + 2)
  const fineEndY = Math.min(maxY, bestY + 2)

  for (let y = fineStartY; y <= fineEndY; y++) {
    for (let x = fineStartX; x <= fineEndX; x++) {
      const score = ncc(image, imgWidth, template, tplWidth, tplHeight, x, y)
      if (score > bestScore) {
        bestScore = score
        bestX = x
        bestY = y
      }
    }
  }

  return { x: bestX, y: bestY, score: bestScore }
}

/**
 * Compute gradient magnitude (simple Sobel-like edge filter).
 * Normalizes for stroke weight: thick and thin strokes produce similar edges.
 */
export function edgeFilter(
  gray: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx =
        -gray[(y - 1) * width + (x - 1)] + gray[(y - 1) * width + (x + 1)]
        - 2 * gray[y * width + (x - 1)] + 2 * gray[y * width + (x + 1)]
        - gray[(y + 1) * width + (x - 1)] + gray[(y + 1) * width + (x + 1)]
      const gy =
        -gray[(y - 1) * width + (x - 1)] - 2 * gray[(y - 1) * width + x] - gray[(y - 1) * width + (x + 1)]
        + gray[(y + 1) * width + (x - 1)] + 2 * gray[(y + 1) * width + x] + gray[(y + 1) * width + (x + 1)]
      out[y * width + x] = Math.min(255, Math.round(Math.sqrt(gx * gx + gy * gy)))
    }
  }
  return out
}

/**
 * Match template at multiple scales (resize template to 5 different sizes),
 * return the best overall match across all scales.
 *
 * When useEdges is true, applies Sobel edge filtering to both image and
 * template before NCC. This normalizes for stroke weight, making thick
 * and thin renderings of the same shape produce similar scores.
 */
export async function matchTemplateMultiScale(
  image: Uint8Array,
  imgWidth: number,
  imgHeight: number,
  templateBuffer: Buffer,
  roiX: number,
  roiY: number,
  roiWidth: number,
  roiHeight: number,
  scales: number[] = [0.7, 0.85, 1.0, 1.15, 1.3],
  useEdges = false,
): Promise<MatchResult> {
  const ops = getImageOps()
  let best: MatchResult = { x: 0, y: 0, score: -1 }

  const matchImage = useEdges ? edgeFilter(image, imgWidth, imgHeight) : image

  const meta = await ops.metadata(templateBuffer)
  for (const scale of scales) {
    const tplW = Math.round(meta.width * scale)
    const tplH = Math.round(meta.height * scale)

    if (tplW < 4 || tplH < 4 || tplW > roiWidth || tplH > roiHeight) continue

    const { data: resized } = await ops.grayscaleRaw(templateBuffer, tplW, tplH)

    let tplPixels = resized
    if (useEdges) {
      tplPixels = edgeFilter(tplPixels, tplW, tplH)
    }

    const result = matchTemplateInROI(
      matchImage, imgWidth, imgHeight,
      tplPixels,
      tplW, tplH,
      roiX, roiY, roiWidth, roiHeight,
    )

    if (result.score > best.score) {
      best = result
    }
  }

  return best
}
