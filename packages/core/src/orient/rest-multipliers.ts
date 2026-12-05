/**
 * Spike (shelved — see docs/ideas/measure-count-completeness.md):
 * read the numeric multiplier printed above each multi-measure rest block.
 *
 * Multi-measure rests are drawn as a thick horizontal bar inside the staff
 * with a bold numeral above (e.g. "8" = 8 bars of rest). The bar itself is
 * detected upstream in `measure-count.ts`; this module recovers the count
 * so we can sum total measures across a voice.
 *
 * Strategy: build ONE small image with every rest's "header region" pasted
 * side by side, run PaddleOCR once on that strip, then map each detected
 * text box back to the rest it came from by x position.
 *
 * Working at the same analysis resolution as the rest detector keeps
 * coordinates aligned with what `detectMeasureCount` returns. Falling back
 * to the original image upstream of the resize would mean re-doing pixel
 * arithmetic to align with full-resolution coordinates — not worth the
 * complexity for the small accuracy gain.
 */

import sharp from "sharp"
import { detectWithPaddle } from "@notegruva/ocr"
import type { MeasureCountResult, RestBlock } from "./measure-count.js"

/**
 * Multiplier search box dimensions, in staff-line pitches above each rest.
 * The numeral sits 1–3 staff spaces above the rest bar (so a piccolo with
 * staffLinePitch≈12px gets a search window roughly 36px tall above the
 * staff top). Slightly wider than the bar horizontally so digits that
 * extend past the bar (multi-digit numbers like "16") still fit.
 */
const SEARCH_PITCHES_ABOVE = 4
const SEARCH_PITCHES_BELOW = 0.5
const SEARCH_HORIZONTAL_PAD = 0.5

/**
 * Vertical padding pasted between adjacent crops in the strip so PaddleOCR
 * doesn't merge two rests' numerals into one detected line.
 */
const STRIP_VERTICAL_GAP_PX = 24

interface CropRef {
  staffIndex: number
  restIndex: number
  width: number
  height: number
  /** Y-offset of the crop in the assembled strip. */
  stripY: number
}

export interface RestMultiplier {
  staffIndex: number
  restIndex: number
  /** The parsed measure count above the rest bar, or null if unreadable. */
  count: number | null
  /** Raw text Paddle returned for the matching region. */
  rawText: string
}

export interface ReadMultipliersOptions {
  /** Override the buffer used for OCR. Default: re-render the analysis-width
   *  image from the source buffer. */
  ocrBufferOverride?: Buffer
}

/**
 * Build per-rest multipliers for one page.
 *
 * The page's MeasureCountResult tells us each rest's pixel range at analysis
 * resolution. We render the page at that same resolution, crop the header
 * region above each rest, paste them into a single strip image, OCR once,
 * and map each digit-only line back to its source rest by Y position.
 */
export async function readRestMultipliers(
  pageBuffer: Buffer,
  measureCount: MeasureCountResult,
  options: ReadMultipliersOptions = {},
): Promise<RestMultiplier[]> {
  if (measureCount.totalRestBlocks === 0) return []

  const { analysisWidth: w, analysisHeight: h } = measureCount
  if (w === 0 || h === 0) return []

  const renderBuffer =
    options.ocrBufferOverride ??
    (await sharp(pageBuffer).resize(w, h).png().toBuffer())

  interface PreparedCrop {
    ref: CropRef
    buffer: Buffer
  }
  const crops: PreparedCrop[] = []
  const results: RestMultiplier[] = []
  let stripY = 0

  for (let si = 0; si < measureCount.staves.length; si++) {
    const staff = measureCount.staves[si]
    if (staff.restBlocks.length === 0) continue
    const staffLinePitch =
      (staff.bottom - staff.top) / 4 || 1 // 5 lines, 4 gaps
    const searchH = Math.max(
      1,
      Math.round(
        staffLinePitch * (SEARCH_PITCHES_ABOVE + SEARCH_PITCHES_BELOW),
      ),
    )
    const padX = Math.max(8, Math.round(staffLinePitch * SEARCH_HORIZONTAL_PAD))

    for (let ri = 0; ri < staff.restBlocks.length; ri++) {
      const rest = staff.restBlocks[ri]
      const left = Math.max(0, rest.left - padX)
      const right = Math.min(w, rest.right + padX)
      const width = right - left
      const top = Math.max(
        0,
        Math.round(staff.top - staffLinePitch * SEARCH_PITCHES_ABOVE),
      )
      const bottom = Math.min(
        h,
        Math.round(staff.top + staffLinePitch * SEARCH_PITCHES_BELOW),
      )
      const height = bottom - top
      if (width <= 0 || height <= 0) {
        results.push({ staffIndex: si, restIndex: ri, count: null, rawText: "" })
        continue
      }

      const cropBuffer = await sharp(renderBuffer)
        .extract({ left, top, width, height })
        .toBuffer()

      crops.push({
        ref: {
          staffIndex: si,
          restIndex: ri,
          width,
          height,
          stripY,
        },
        buffer: cropBuffer,
      })
      results.push({ staffIndex: si, restIndex: ri, count: null, rawText: "" })
      stripY += height + STRIP_VERTICAL_GAP_PX
    }
  }

  if (crops.length === 0) return results

  // Compose all crops vertically into one strip. We let sharp pad to the
  // widest crop's width so every row is the same length.
  const stripWidth = Math.max(...crops.map((c) => c.ref.width))
  const stripHeight = stripY
  const composite = crops.map((c) => ({
    input: c.buffer,
    left: 0,
    top: c.ref.stripY,
  }))
  const stripBuffer = await sharp({
    create: {
      width: stripWidth,
      height: stripHeight,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite(composite)
    .png()
    .toBuffer()

  const ocrLines = await detectWithPaddle(stripBuffer)

  // Map each digit-only line back to its source rest by which crop's
  // vertical range its bounding box falls into. A line may straddle a gap
  // (unlikely) — pick the crop whose Y center is closest.
  for (const line of ocrLines) {
    const digits = line.text.replace(/\D+/g, "")
    if (digits.length === 0) continue
    const count = parseInt(digits, 10)
    if (!Number.isFinite(count) || count <= 0 || count > 999) continue

    const box = line.box
    if (!box || box.length === 0) continue
    const yCenter =
      box.reduce((sum, p) => sum + (p[1] ?? 0), 0) / box.length

    let bestIdx = -1
    let bestDist = Number.POSITIVE_INFINITY
    for (let i = 0; i < crops.length; i++) {
      const c = crops[i]
      const cropCenter = c.ref.stripY + c.ref.height / 2
      const dist = Math.abs(yCenter - cropCenter)
      if (dist < bestDist) {
        bestDist = dist
        bestIdx = i
      }
    }
    if (bestIdx < 0) continue

    const ref = crops[bestIdx].ref
    const target = results.find(
      (r) => r.staffIndex === ref.staffIndex && r.restIndex === ref.restIndex,
    )
    if (!target) continue

    // Prefer the OCR line whose Y is closest to this crop's center, in case
    // multiple lines mapped here. First write wins by default; replace only
    // if the new line is closer and the current count is null.
    if (target.count === null) {
      target.count = count
      target.rawText = line.text
    }
  }

  return results
}
