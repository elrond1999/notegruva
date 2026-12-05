/**
 * Orientation detection (0 / 90 / 180 / 270 degrees).
 *
 * Two signals for horizontal/vertical classification:
 * 1. Sobel edge energy ratio — determines whether staff lines run
 *    horizontally or vertically.
 * 2. Content aspect ratio (from edge profiles) — sheet music is portrait;
 *    landscape content suggests 90/270 rotation.
 *
 * Disambiguation (0 vs 180, 90 vs 270) uses connected-component text
 * gravity: most glyphs have a consistent center-of-mass bias that flips
 * with orientation. Falls back to crop-relative ink density when too few
 * components are found.
 */

import type { Orientation, EdgeProfiles, CropBox } from "./types.js"
import { sobelEnergy, inkDensity, textGravity } from "@notegruva/image"

/** Threshold for energy ratio to classify as horizontal staff lines. */
const HORIZONTAL_THRESHOLD = 1.2

/** Threshold for energy ratio to classify as vertical staff lines. */
const VERTICAL_THRESHOLD = 1 / HORIZONTAL_THRESHOLD

/** Minimum text-sized components for gravity signal to be trusted. */
const GRAVITY_MIN_COMPS = 10

/**
 * Minimum absolute meanOffset for gravity to be decisive.
 * Below this the per-component offset is indistinguishable from noise
 * regardless of how many components were found.
 */
const GRAVITY_MIN_MAGNITUDE = 0.02

/**
 * Minimum gravity score (nComps × |meanOffset|) for the signal to be
 * trusted. Many components with a small but consistent offset is
 * statistically significant — e.g. 140 comps × 0.035 = 4.9 is strong,
 * while 12 comps × 0.025 = 0.3 is noise.
 */
const GRAVITY_SCORE_MIN = 1.5

/**
 * Fraction of crop dimension used for fallback density comparison.
 * 25% captures enough of the page to reveal structural asymmetry
 * (title/first-system ornaments at top vs sparse ending at bottom).
 * The previous 5% was too narrow — staff lines made both edges
 * similarly dense, causing false 0° on upside-down pages.
 */
const DENSITY_REGION = 0.25

/**
 * Minimum absolute density difference for fallback density vote.
 * Raised from 0.003 to match the wider 25% density region — crop-boundary
 * rounding can create ~1% artificial asymmetry, but real title signals
 * produce 3-10% differences, so 1.5% safely filters noise.
 */
const DENSITY_MIN_DIFF = 0.015

/** Content aspect ratio above this is considered landscape. */
const LANDSCAPE_THRESHOLD = 1.15

/**
 * Detect page orientation from grayscale pixel buffer and edge profiles.
 *
 * Two signals (Sobel energy + content aspect ratio) with Sobel winning
 * on disagreement. Returns the rotation needed to make the page upright.
 */
export function detectOrientationWithProfiles(
  gray: Uint8Array,
  width: number,
  height: number,
  profiles: EdgeProfiles,
  crop: CropBox,
): Orientation {
  const energy = sobelEnergy(gray, width, height)

  // Avoid division by zero
  if (energy.horizontal === 0 && energy.vertical === 0) return 0

  const ratio =
    energy.horizontal === 0
      ? Infinity
      : energy.vertical / energy.horizontal

  // Sobel signal: horizontal vs vertical staff lines
  const sobelSaysVertical = ratio > HORIZONTAL_THRESHOLD
  const sobelSaysHorizontal = ratio < VERTICAL_THRESHOLD

  // Aspect ratio signal from profiles
  const contentAspect = computeContentAspect(profiles, width, height)
  const aspectSaysLandscape = contentAspect > LANDSCAPE_THRESHOLD

  if (sobelSaysVertical) {
    return disambiguateVertical(gray, width, height, crop)
  }

  if (sobelSaysHorizontal) {
    return disambiguateHorizontal(gray, width, height, crop)
  }

  // Ambiguous Sobel — use aspect ratio as tiebreaker
  if (aspectSaysLandscape) {
    return disambiguateVertical(gray, width, height, crop)
  }

  return disambiguateHorizontal(gray, width, height, crop)
}

/**
 * Compute content width/height ratio from edge profiles.
 * Returns width/height ratio (>1 = landscape).
 */
function computeContentAspect(
  profiles: EdgeProfiles,
  width: number,
  height: number,
): number {
  // Find content bounds from top/bottom profiles
  let minTop = height
  let maxBottom = 0
  let topCount = 0
  let bottomCount = 0
  for (let x = 0; x < width; x++) {
    if (profiles.top[x] !== -1) {
      minTop = Math.min(minTop, profiles.top[x])
      topCount++
    }
    if (profiles.bottom[x] !== -1) {
      maxBottom = Math.max(maxBottom, profiles.bottom[x])
      bottomCount++
    }
  }

  // Find content bounds from left/right profiles
  let minLeft = width
  let maxRight = 0
  let leftCount = 0
  let rightCount = 0
  for (let y = 0; y < height; y++) {
    if (profiles.left[y] !== -1) {
      minLeft = Math.min(minLeft, profiles.left[y])
      leftCount++
    }
    if (profiles.right[y] !== -1) {
      maxRight = Math.max(maxRight, profiles.right[y])
      rightCount++
    }
  }

  // Need sufficient data from at least top+bottom or left+right
  const hasVertical = topCount > width * 0.2 && bottomCount > width * 0.2
  const hasHorizontal = leftCount > height * 0.2 && rightCount > height * 0.2

  if (!hasVertical || !hasHorizontal) return 1 // neutral — no signal

  const contentWidth = Math.max(1, maxRight - minLeft)
  const contentHeight = Math.max(1, maxBottom - minTop)
  return contentWidth / contentHeight
}

/**
 * Staff lines are horizontal (correct or upside down).
 * Primary signal: text gravity (positive = upside down).
 * Fallback: crop-relative ink density (first vs last 5%).
 */
function disambiguateHorizontal(
  gray: Uint8Array,
  width: number,
  _height: number,
  crop: CropBox,
): Orientation {
  // Density signal (structural: title/header at top → top denser)
  const regionH = Math.max(1, Math.floor(crop.height * DENSITY_REGION))
  const topDensity = inkDensity(gray, width, crop.top, crop.left, crop.width, regionH)
  const bottomDensity = inkDensity(
    gray, width, crop.top + crop.height - regionH, crop.left, crop.width, regionH,
  )
  const densityDiff = bottomDensity - topDensity

  // Gravity signal (component center-of-mass bias)
  const grav = textGravity(gray, width, _height, "vertical")

  const gravScore = grav.nComps * Math.abs(grav.meanOffset)
  if (grav.nComps >= GRAVITY_MIN_COMPS && Math.abs(grav.meanOffset) > GRAVITY_MIN_MAGNITUDE && gravScore > GRAVITY_SCORE_MIN) {
    // Score-based gate passed — gravity is statistically significant,
    // trust it without requiring density agreement.
    return grav.meanOffset > 0 ? 180 : 0
  }

  // Gravity weak or insufficient — use density alone
  if (densityDiff > DENSITY_MIN_DIFF) return 180
  return 0
}

/**
 * Staff lines are vertical (page rotated 90 or 270).
 * Primary signal: text gravity (positive = title on right → 270).
 * Fallback: crop-relative ink density (first vs last 5%).
 */
function disambiguateVertical(
  gray: Uint8Array,
  width: number,
  height: number,
  crop: CropBox,
): Orientation {
  // Density signal (structural: title/header at left edge → left denser)
  const regionW = Math.max(1, Math.floor(crop.width * DENSITY_REGION))
  const leftDensity = inkDensity(gray, width, crop.top, crop.left, regionW, crop.height)
  const rightDensity = inkDensity(
    gray, width, crop.top, crop.left + crop.width - regionW, regionW, crop.height,
  )
  const densityDiff = rightDensity - leftDensity

  // Gravity signal (component center-of-mass bias)
  const grav = textGravity(gray, width, height, "horizontal")

  const gravScore = grav.nComps * Math.abs(grav.meanOffset)
  if (grav.nComps >= GRAVITY_MIN_COMPS && Math.abs(grav.meanOffset) > GRAVITY_MIN_MAGNITUDE && gravScore > GRAVITY_SCORE_MIN) {
    // Score-based gate passed — gravity is statistically significant,
    // trust it without requiring density agreement.
    return grav.meanOffset > 0 ? 270 : 90
  }

  // Gravity weak or insufficient — use density alone
  if (densityDiff > DENSITY_MIN_DIFF) return 270
  return 90
}
