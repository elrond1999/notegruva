import type { SkewResult } from "../clean/detect-skew.js"
import type { ImageType } from "../clean/types.js"

/**
 * The rotation (degrees, as sharp turns: positive is clockwise) that makes the
 * page level, from the two tilt measurements.
 *
 * The projection sweep decides alone when it found a peak. It measures the
 * staff lines themselves, and lands within 0.1° of them. It must not be
 * averaged with the OCR angle: PaddleOCR v5 gives upright boxes (x, y, width,
 * height), so its angle is 0° however far the page leans, and the average took
 * out only half the tilt (157 of 220 pages of one set, 2026-12-16).
 *
 * The OCR angle counts only when the sweep found nothing, which needs an engine
 * that gives turned boxes (the v4 fallback). Short labels are noisy on a music
 * page, so half of it is used there.
 */
export function skewCorrection(
  sweep: SkewResult,
  ocrAngle: number | null,
  imageType: ImageType,
): number {
  if (sweep.fromVariance || ocrAngle === null) return level(sweep.angle)
  return level(imageType === "cover" ? ocrAngle : ocrAngle / 2)
}

/** Turn back by the measured tilt, without the `-0` that negating 0 gives. */
function level(angle: number): number {
  return angle === 0 ? 0 : -angle
}
