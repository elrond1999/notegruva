/**
 * Orientation detection by comparing PaddleOCR readability at 0° vs 180°.
 *
 * Runs text detection on the original and 180°-rotated image in parallel.
 * The rotation producing more readable, longer text wins.
 */

import sharp from "sharp"
import type { OrientSignal } from "./types.js"
import { detectWithPaddle } from "@notegruva/ocr"
import type { PaddleLine } from "@notegruva/ocr"

/** Downscale width for OCR — balances speed vs accuracy. */
const OCR_WIDTH = 800

/** Score an array of OCR lines: sum(mean * text.length) */
function scoreLines(lines: PaddleLine[]): number {
  return lines.reduce((sum, l) => sum + l.mean * l.text.length, 0)
}

/**
 * Detect orientation by comparing PaddleOCR output at 0° vs 180°.
 *
 * Passes PNG buffers directly to PaddleOCR — no temp files needed.
 */
export async function detectOrientationOcr(
  pngBuffer: Buffer,
): Promise<OrientSignal> {
  const metadata = await sharp(pngBuffer).metadata()
  const width = metadata.width ?? 0
  if (width === 0) {
    return { orientation: 0, confidence: 0, method: "paddle-ocr" }
  }

  // Downscale for faster OCR
  const scale = Math.min(1, OCR_WIDTH / width)
  const smallBuffer = scale < 1
    ? await sharp(pngBuffer)
        .resize(Math.round(width * scale), undefined, { fit: "inside" })
        .png()
        .toBuffer()
    : pngBuffer

  // Rotate 180°
  const rotatedBuffer = await sharp(smallBuffer)
    .rotate(180)
    .png()
    .toBuffer()

  // detectWithPaddle now accepts Buffer directly — no temp files
  const [lines0, lines180] = await Promise.all([
    detectWithPaddle(smallBuffer),
    detectWithPaddle(rotatedBuffer),
  ])

  const score0 = scoreLines(lines0)
  const score180 = scoreLines(lines180)

  // No text detected in either orientation
  if (score0 === 0 && score180 === 0) {
    return { orientation: 0, confidence: 0, method: "paddle-ocr" }
  }

  const total = score0 + score180
  const diff = Math.abs(score180 - score0)
  const confidence = Math.min(1, diff / total)

  if (score180 > score0) {
    return { orientation: 180, confidence, method: "paddle-ocr" }
  }

  return { orientation: 0, confidence, method: "paddle-ocr" }
}
