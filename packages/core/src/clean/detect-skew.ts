/**
 * Skew angle detection (-15..+15 degrees) via projection profile variance.
 *
 * Primary method: coarse-to-fine sweep of projection profile variance.
 * At each candidate angle, projects all ink pixels onto the rotated y-axis
 * and measures the variance of the resulting histogram. The angle that
 * maximizes variance aligns horizontal content (staff lines, text) into
 * the sharpest peaks. This is robust to periodic patterns (staff lines)
 * where the previous cross-correlation method produced aliased results.
 *
 * Falls back to edge-profile regression if the variance signal is flat
 * (insufficient content).
 */

import type { EdgeProfiles } from "./types.js"
import {
  projectionProfile,
  variance,
  linearRegression,
  filterOutliersByMAD,
} from "@notegruva/image"

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum skew angle to return. */
const MAX_SKEW = 15

/** Coarse sweep step size in degrees. */
const COARSE_STEP = 1

/** Fine sweep step size in degrees. */
const FINE_STEP = 0.1

/** Fine sweep half-range around the coarse best (degrees). */
const FINE_HALF_RANGE = 2

/**
 * Minimum ratio of best variance to variance at 0° to trust the result.
 * If the landscape is too flat the signal is noise.
 */
const MIN_VARIANCE_IMPROVEMENT = 1.01

// Profile fallback constants
const MIN_VALID_FRACTION = 0.3
const MIN_PROFILE_R_SQUARED = 0.5
const AGREEMENT_THRESHOLD = 0.5

// ---------------------------------------------------------------------------
// Main algorithm
// ---------------------------------------------------------------------------

export interface SkewResult {
  /** Detected skew angle in degrees. */
  angle: number
  /** True when the variance sweep found a real peak (even at 0°). */
  fromVariance: boolean
}

/**
 * Detect skew angle from grayscale image data.
 *
 * Primary: projection profile variance maximization (coarse-to-fine sweep).
 * Fallback: edge-profile regression if the variance signal is unreliable.
 */
export function detectSkew(
  gray: Uint8Array,
  width: number,
  height: number,
  profiles: EdgeProfiles,
): SkewResult {
  const result = detectSkewByVariance(gray, width, height)
  if (result !== null) return { angle: clampAndRound(result), fromVariance: true }

  return { angle: fallbackToProfiles(profiles, width), fromVariance: false }
}

// ---------------------------------------------------------------------------
// Projection profile variance sweep
// ---------------------------------------------------------------------------

/**
 * Coarse-to-fine projection profile variance sweep.
 *
 * 1. Coarse pass: -MAX_SKEW..+MAX_SKEW at COARSE_STEP intervals
 * 2. Fine pass: best_coarse ± FINE_HALF_RANGE at FINE_STEP intervals
 *
 * Returns the angle in degrees, or null if the signal is too flat.
 */
function detectSkewByVariance(
  gray: Uint8Array,
  width: number,
  height: number,
): number | null {
  // Coarse sweep
  let bestAngle = 0
  let bestVar = -1
  let varAt0 = -1

  for (let a = -MAX_SKEW; a <= MAX_SKEW; a += COARSE_STEP) {
    const prof = projectionProfile(gray, width, height, a)
    const v = variance(prof)
    if (a === 0) varAt0 = v
    if (v > bestVar) {
      bestVar = v
      bestAngle = a
    }
  }

  const coarseAngle = bestAngle

  // Fine sweep around coarse best. It runs before the result is judged: at a
  // tilt of about half a degree the true peak falls between two coarse steps,
  // where neither neighbour looks better than 0°.
  const fineStart = Math.max(-MAX_SKEW, bestAngle - FINE_HALF_RANGE)
  const fineEnd = Math.min(MAX_SKEW, bestAngle + FINE_HALF_RANGE)

  for (let a = fineStart; a <= fineEnd; a += FINE_STEP) {
    const prof = projectionProfile(gray, width, height, a)
    const v = variance(prof)
    if (v > bestVar) {
      bestVar = v
      bestAngle = a
    }
  }

  // Still climbing at the end of the range: there is no peak in it. That is
  // cover art or a photo, not lines 15° off.
  if (Math.abs(bestAngle) > MAX_SKEW - FINE_STEP / 2) return null

  // A tilt that isn't meaningfully better than 0° is noise: the image has no
  // directional content, so there is no skew to detect. A coarse best of 0° is
  // a reading of its own (the page is level, or within a degree of it).
  if (coarseAngle !== 0 && bestVar < varAt0 * MIN_VARIANCE_IMPROVEMENT) return null

  return bestAngle
}

// ---------------------------------------------------------------------------
// Profile fallback (edge regression)
// ---------------------------------------------------------------------------

function fallbackToProfiles(profiles: EdgeProfiles, width: number): number {
  const profileAngle = detectSkewFromProfiles(profiles, width)
  return profileAngle !== null ? clampAndRound(profileAngle) : 0
}

function detectSkewFromProfiles(
  profiles: EdgeProfiles,
  width: number,
): number | null {
  const topResult = regressProfile(profiles.top, width)
  const bottomResult = regressProfile(profiles.bottom, width)

  if (topResult === null && bottomResult === null) return null
  if (topResult === null) return bottomResult!.angle
  if (bottomResult === null) return topResult.angle

  const diff = Math.abs(topResult.angle - bottomResult.angle)
  if (diff <= AGREEMENT_THRESHOLD) {
    return (topResult.angle + bottomResult.angle) / 2
  }

  return topResult.rSquared >= bottomResult.rSquared
    ? topResult.angle
    : bottomResult.angle
}

function regressProfile(
  profile: Int32Array,
  length: number,
): { angle: number; rSquared: number } | null {
  let validCount = 0
  for (let i = 0; i < length; i++) {
    if (profile[i] !== -1) validCount++
  }

  if (validCount < length * MIN_VALID_FRACTION) return null

  const xs = new Int32Array(length)
  for (let i = 0; i < length; i++) xs[i] = i

  const { filteredXs, filteredYs } = filterOutliersByMAD(xs, profile)
  if (filteredXs.length < 2) return null

  const { slope, rSquared } = linearRegression(filteredXs, filteredYs)
  if (rSquared < MIN_PROFILE_R_SQUARED) return null

  const angle = Math.atan(slope) * (180 / Math.PI)
  return { angle, rSquared }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clampAndRound(deg: number): number {
  const clamped = Math.max(-MAX_SKEW, Math.min(MAX_SKEW, deg))
  return Math.round(clamped * 10) / 10
}
