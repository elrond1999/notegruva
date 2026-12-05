/**
 * Image type detection: classify scanned pages as "sheet" or "cover".
 *
 * Cover images (like a song's front page with illustrations) are typically
 * colorful with large filled areas and no staff lines. Sheet music is
 * essentially grayscale (black ink on white paper) with strong horizontal
 * staff-line structure.
 *
 * Primary signal: **color saturation** — the fraction of non-background
 * pixels that carry significant chroma. Sheet music has near-zero saturation
 * even when scanned in color, while covers have substantial color content.
 *
 * Secondary signal: **ink density** — covers tend to have much higher ink
 * coverage than sheets (large filled illustration areas vs sparse notation).
 */

import type { ImageType } from "./types.js"

/**
 * Minimum saturation (0-255) for a pixel to be considered "colored".
 * Low enough to catch washed-out scans, high enough to ignore scanner noise.
 */
const SATURATION_THRESHOLD = 25

/**
 * Fraction of content pixels that must be colored to classify as cover.
 * A typical color cover has 15-60% colored pixels; sheets have <2%.
 */
const COLOR_FRACTION_THRESHOLD = 0.05

/**
 * Pixels brighter than this in all channels are "background" (white paper)
 * and excluded from the saturation analysis to avoid noise.
 */
const BACKGROUND_BRIGHTNESS = 230

/**
 * Pixels darker than this in all channels are "ink" and also excluded —
 * pure black ink has zero saturation regardless of image type.
 */
const INK_DARKNESS = 30

/**
 * Classify an image as sheet music or cover from its raw RGB pixel data.
 *
 * Operates on the downscaled analysis buffer for performance.
 * Expects 3-channel (RGB) interleaved data.
 */
export function detectImageType(
  rgb: Uint8Array,
  width: number,
  height: number,
): ImageType {
  const totalPixels = width * height
  let contentPixels = 0
  let coloredPixels = 0

  for (let i = 0; i < totalPixels; i++) {
    const r = rgb[i * 3]
    const g = rgb[i * 3 + 1]
    const b = rgb[i * 3 + 2]

    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)

    // Skip background (near-white) and pure ink (near-black)
    if (min > BACKGROUND_BRIGHTNESS) continue
    if (max < INK_DARKNESS) continue

    contentPixels++

    // Saturation = max - min (simpler than HSV fraction, avoids division)
    if (max - min >= SATURATION_THRESHOLD) {
      coloredPixels++
    }
  }

  if (contentPixels === 0) return "sheet"

  const colorFraction = coloredPixels / contentPixels
  return colorFraction >= COLOR_FRACTION_THRESHOLD ? "cover" : "sheet"
}
