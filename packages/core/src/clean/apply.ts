/**
 * Apply detected crop to the full-resolution image,
 * returning the result as an in-memory PNG buffer.
 */

import sharp from "sharp"
import type { CleanAnalysis } from "./types.js"

/**
 * Apply crop, returning the cleaned image as a PNG buffer.
 *
 * Returns null when no transforms are needed (caller should use original).
 */
export async function applyTransforms(
  input: string | Buffer,
  analysis: CleanAnalysis,
  originalWidth: number,
  originalHeight: number,
  analysisWidth: number,
  analysisHeight: number,
): Promise<Buffer | null> {
  const { crop, isBlank } = analysis

  if (isBlank) return null

  const scaleX = originalWidth / analysisWidth
  const scaleY = originalHeight / analysisHeight

  const needsCrop =
    crop.left > 2 ||
    crop.top > 2 ||
    crop.width < analysisWidth - 4 ||
    crop.height < analysisHeight - 4

  if (!needsCrop) return null

  const extractLeft = clamp(Math.round(crop.left * scaleX), 0, originalWidth - 1)
  const extractTop = clamp(Math.round(crop.top * scaleY), 0, originalHeight - 1)
  const extractWidth = clamp(Math.round(crop.width * scaleX), 1, originalWidth - extractLeft)
  const extractHeight = clamp(Math.round(crop.height * scaleY), 1, originalHeight - extractTop)

  return sharp(input)
    .extract({
      left: extractLeft,
      top: extractTop,
      width: extractWidth,
      height: extractHeight,
    })
    .png({ compressionLevel: 9 })
    .toBuffer()
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
