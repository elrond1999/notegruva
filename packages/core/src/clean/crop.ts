/**
 * Content-edge crop calculator.
 *
 * Scans inward from each edge of the image to find the first row/column
 * with significant ink, then adds a uniform padding around the content.
 */

import type { CropBox, CropResult, EdgeProfiles } from "./types.js"

/** Pixel value below which a pixel is considered "ink". */
const INK_THRESHOLD = 200

/** Minimum dark pixels in a row/column to count as significant. */
const MIN_INK_PIXELS = 5

/** Minimum consecutive significant rows/columns to confirm a content edge. */
const MIN_CONSECUTIVE = 2

/** Padding (px at analysis resolution) added outside the detected content edges. */
export const PADDING = 25

/**
 * Compute a crop box by scanning inward from each edge to find
 * where content starts, then adding uniform padding.
 */
export function computeCrop(
  gray: Uint8Array,
  width: number,
  height: number,
): CropBox {
  return computeCropWithProfiles(gray, width, height).crop
}

/** Margin (px) around the detected edge to scan for profiles. */
const PROFILE_MARGIN = 5

/**
 * Compute crop box and collect edge profiles (per-column/per-row
 * first-ink positions near each detected edge). The profiles encode
 * the skew angle as slope of the content boundary.
 */
export function computeCropWithProfiles(
  gray: Uint8Array,
  width: number,
  height: number,
): CropResult {
  const topEdge = findEdge(gray, width, height, "top")
  const bottomEdge = findEdge(gray, width, height, "bottom")
  const leftEdge = findEdge(gray, width, height, "left")
  const rightEdge = findEdge(gray, width, height, "right")

  const cropLeft = Math.max(0, leftEdge - PADDING)
  const cropTop = Math.max(0, topEdge - PADDING)
  const cropRight = Math.min(width, rightEdge + PADDING)
  const cropBottom = Math.min(height, bottomEdge + PADDING)

  const crop: CropBox = {
    left: cropLeft,
    top: cropTop,
    width: Math.max(1, cropRight - cropLeft),
    height: Math.max(1, cropBottom - cropTop),
  }

  // Collect edge profiles near the detected content edges.
  // Scan range: from just outside the detected edge toward the center,
  // wide enough to capture any tilt up to ±15°.
  const profiles: EdgeProfiles = {
    top: new Int32Array(width).fill(-1),
    bottom: new Int32Array(width).fill(-1),
    left: new Int32Array(height).fill(-1),
    right: new Int32Array(height).fill(-1),
  }

  const midY = Math.round((topEdge + bottomEdge) / 2)
  const midX = Math.round((leftEdge + rightEdge) / 2)

  // Top profile: for each column, scan downward from near the top edge toward center
  const topStart = Math.max(0, topEdge - PROFILE_MARGIN)
  for (let x = 0; x < width; x++) {
    for (let y = topStart; y < midY; y++) {
      if (gray[y * width + x] < INK_THRESHOLD) {
        profiles.top[x] = y
        break
      }
    }
  }

  // Bottom profile: for each column, scan upward from near the bottom edge toward center
  const botStart = Math.min(height - 1, bottomEdge + PROFILE_MARGIN)
  for (let x = 0; x < width; x++) {
    for (let y = botStart; y >= midY; y--) {
      if (gray[y * width + x] < INK_THRESHOLD) {
        profiles.bottom[x] = y
        break
      }
    }
  }

  // Left profile: for each row, scan rightward from near the left edge toward center
  const leftStart = Math.max(0, leftEdge - PROFILE_MARGIN)
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width
    for (let x = leftStart; x < midX; x++) {
      if (gray[rowOffset + x] < INK_THRESHOLD) {
        profiles.left[y] = x
        break
      }
    }
  }

  // Right profile: for each row, scan leftward from near the right edge toward center
  const rightStart = Math.min(width - 1, rightEdge + PROFILE_MARGIN)
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width
    for (let x = rightStart; x >= midX; x--) {
      if (gray[rowOffset + x] < INK_THRESHOLD) {
        profiles.right[y] = x
        break
      }
    }
  }

  return { crop, profiles }
}

type Edge = "top" | "bottom" | "left" | "right"

/**
 * Scan inward from the given edge to find the first row/column with
 * significant ink content. Returns the position of the content edge.
 */
function findEdge(
  gray: Uint8Array,
  width: number,
  height: number,
  edge: Edge,
): number {
  const isHorizontal = edge === "top" || edge === "bottom"
  const span = isHorizontal ? height : width
  const reverse = edge === "bottom" || edge === "right"

  let consecutive = 0

  for (let i = 0; i < span; i++) {
    const pos = reverse ? span - 1 - i : i
    const inkCount = isHorizontal
      ? countRowInk(gray, width, pos)
      : countColInk(gray, width, height, pos)

    if (inkCount >= MIN_INK_PIXELS) {
      consecutive++
      if (consecutive >= MIN_CONSECUTIVE) {
        // Return the outermost position of the consecutive run
        return reverse
          ? pos + (MIN_CONSECUTIVE - 1)
          : pos - (MIN_CONSECUTIVE - 1)
      }
    } else {
      consecutive = 0
    }
  }

  // Fallback: no content found, return the edge itself
  return reverse ? span : 0
}

/** Count dark pixels in a row. */
function countRowInk(gray: Uint8Array, width: number, y: number): number {
  const offset = y * width
  let count = 0
  for (let x = 0; x < width; x++) {
    if (gray[offset + x] < INK_THRESHOLD) count++
  }
  return count
}

/** Count dark pixels in a column. */
function countColInk(gray: Uint8Array, width: number, height: number, x: number): number {
  let count = 0
  for (let y = 0; y < height; y++) {
    if (gray[y * width + x] < INK_THRESHOLD) count++
  }
  return count
}
