/**
 * Orientation detection using structural analysis of the image.
 *
 * Pure TypeScript — no native dependencies, serverless-safe.
 *
 * Three complementary signals:
 *
 * 1. **Sobel energy ratio** — determines whether staff lines run
 *    horizontally or vertically (90°/270° detection).
 *
 * 2. **Ink density asymmetry** — sheet music has structural asymmetry:
 *    the title/header occupies the first ~20% of the page and has
 *    denser, more varied ink than the sparse ending. Comparing
 *    first-quarter vs last-quarter density disambiguates 0° vs 180°.
 *
 * 3. **Text gravity** (connected component center-of-mass) — most
 *    glyphs have descenders/ascenders that create a consistent
 *    vertical bias. Flipped text reverses this bias.
 */

import type { Orientation } from "../clean/types.js"
import type { OrientSignal } from "./types.js"
import { sobelEnergy, inkDensity, textGravity } from "@notegruva/image"

/** Analysis resolution — downscale to this width for speed. */
const ANALYSIS_WIDTH = 400

/** Ink threshold used for density analysis in this module. */
const DENSITY_INK_THRESHOLD = 160

/**
 * Detect page orientation using structural pixel analysis.
 *
 * Uses Sobel energy ratio for horizontal/vertical classification,
 * then ink density asymmetry + text gravity for 0/180 and 90/270
 * disambiguation.
 */
export function detectOrientationStructural(
  gray: Uint8Array,
  width: number,
  height: number,
): OrientSignal {
  const energy = sobelEnergy(gray, width, height)

  if (energy.horizontal === 0 && energy.vertical === 0) {
    return { orientation: 0, confidence: 0, method: "structural" }
  }

  const ratio = energy.horizontal === 0
    ? Infinity
    : energy.vertical / energy.horizontal

  // Determine if staff lines are horizontal or vertical
  const isVertical = ratio > 1.2

  if (isVertical) {
    // Staff lines are vertical → page rotated 90° or 270°
    return disambiguateVertical(gray, width, height)
  }

  // Staff lines horizontal (or ambiguous → treat as horizontal for sheet music)
  return disambiguateHorizontal(gray, width, height)
}

/**
 * Disambiguate 0° vs 180° for horizontal staff lines.
 *
 * Combines two signals:
 * 1. Ink density: title region at top is typically denser than the
 *    sparse last few measures at bottom.
 * 2. Text gravity: glyphs have a consistent center-of-mass bias.
 */
function disambiguateHorizontal(
  gray: Uint8Array,
  width: number,
  height: number,
): OrientSignal {
  // Density comparison: first 25% vs last 25%
  const regionH = Math.max(1, Math.floor(height * 0.25))
  const topDensity = inkDensity(gray, width, 0, 0, width, regionH, DENSITY_INK_THRESHOLD)
  const bottomDensity = inkDensity(gray, width, height - regionH, 0, width, regionH, DENSITY_INK_THRESHOLD)
  const densityDiff = topDensity - bottomDensity

  // Text gravity
  const grav = textGravity(gray, width, height, "vertical")
  const gravScore = grav.nComps * Math.abs(grav.meanOffset)

  // Combine signals
  let vote180 = 0
  let vote0 = 0
  let signalCount = 0

  // Density signal: more ink at top → upright (0°), more at bottom → flipped (180°)
  if (Math.abs(densityDiff) > 0.005) {
    signalCount++
    if (densityDiff > 0) vote0 += Math.min(1, Math.abs(densityDiff) * 50)
    else vote180 += Math.min(1, Math.abs(densityDiff) * 50)
  }

  // Gravity signal: negative offset → upright, positive → flipped
  if (grav.nComps >= 10 && gravScore > 1.0) {
    signalCount++
    if (grav.meanOffset > 0) vote180 += Math.min(1, gravScore / 3)
    else vote0 += Math.min(1, gravScore / 3)
  }

  if (signalCount === 0) {
    return { orientation: 0, confidence: 0, method: "structural" }
  }

  const total = vote0 + vote180
  if (total === 0) {
    return { orientation: 0, confidence: 0, method: "structural" }
  }

  const confidence = Math.min(1, Math.abs(vote180 - vote0) / total)

  if (vote180 > vote0) {
    return { orientation: 180, confidence, method: "structural" }
  }
  return { orientation: 0, confidence, method: "structural" }
}

/**
 * Disambiguate 90° vs 270° for vertical staff lines.
 */
function disambiguateVertical(
  gray: Uint8Array,
  width: number,
  height: number,
): OrientSignal {
  const regionW = Math.max(1, Math.floor(width * 0.25))
  const leftDensity = inkDensity(gray, width, 0, 0, regionW, height, DENSITY_INK_THRESHOLD)
  const rightDensity = inkDensity(gray, width, 0, width - regionW, regionW, height, DENSITY_INK_THRESHOLD)
  const densityDiff = leftDensity - rightDensity

  const grav = textGravity(gray, width, height, "horizontal")
  const gravScore = grav.nComps * Math.abs(grav.meanOffset)

  let vote90 = 0
  let vote270 = 0
  let signalCount = 0

  if (Math.abs(densityDiff) > 0.005) {
    signalCount++
    if (densityDiff > 0) vote90 += Math.min(1, Math.abs(densityDiff) * 50)
    else vote270 += Math.min(1, Math.abs(densityDiff) * 50)
  }

  if (grav.nComps >= 10 && gravScore > 1.0) {
    signalCount++
    if (grav.meanOffset > 0) vote270 += Math.min(1, gravScore / 3)
    else vote90 += Math.min(1, gravScore / 3)
  }

  if (signalCount === 0) {
    return { orientation: 90, confidence: 0, method: "structural" }
  }

  const total = vote90 + vote270
  if (total === 0) {
    return { orientation: 90, confidence: 0, method: "structural" }
  }

  const confidence = Math.min(1, Math.abs(vote270 - vote90) / total)

  if (vote270 > vote90) {
    return { orientation: 270, confidence, method: "structural" }
  }
  return { orientation: 90, confidence, method: "structural" }
}

/** Exported analysis width for callers to downscale consistently. */
export { ANALYSIS_WIDTH as HOUGH_ANALYSIS_WIDTH }

// Re-export under original name for backward compat with tests
export { detectOrientationStructural as detectOrientationHough }
