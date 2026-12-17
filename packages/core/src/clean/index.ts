/**
 * Image cleanup pipeline: crop and bleed erasure.
 *
 * Expects an already-oriented image (from the orient stage).
 * Orchestrates detection on a downscaled version for performance,
 * then applies transforms once on the full-resolution original.
 * Returns an in-memory PNG buffer — no temp files written.
 */

import { readFile } from "node:fs/promises"
import sharp from "sharp"
import type { CleanResult, CleanAnalysis, CleanOptions } from "./types.js"
import { computeCropWithProfiles } from "./crop.js"
import { applyTransforms } from "./apply.js"
import { detectBleed } from "./detect-bleed.js"
import { trimShadowEdges } from "./detect-shadow.js"
import { trimEdgeLines } from "./detect-edge-line.js"
import { countStaffSystems } from "../orient/staff-count.js"
import { detectFinalBarline } from "../orient/final-barline.js"
import { detectRehearsalMarks } from "../orient/rehearsal-marks.js"

export { detectScanCut, findScanCut } from "./scan-cut.js"
export type { ScanCut, ScanEdge } from "./scan-cut.js"
// Pencil on a page as scanned: which copy of a page is clean (pipeline/pencil-copy.ts).
export { measurePencil, PENCIL_ANALYSIS_WIDTH } from "@notegruva/image"
export type { CropBox, Orientation, CleanAnalysis, CleanOptions, CleanResult, EdgeProfiles, CropResult, ImageType, BleedResult, BleedEdges, BleedZone } from "./types.js"

/** Target width for analysis (balance speed vs accuracy). */
const ANALYSIS_WIDTH = 800

/**
 * Standard deviation below this means blank page.
 * A blank page (uniform white) has stdev ≈ 0-2.
 * A content page (ink on white) has stdev > 20.
 */
const BLANK_STDEV_THRESHOLD = 5

/**
 * Clean an oriented image: detect and apply crop + bleed erasure.
 *
 * Returns the cleaned image as a PNG buffer and the analysis results.
 * If the image is blank or needs no transforms, returns the original bytes.
 *
 * Rehearsal-mark detection (OCR, with a VLM fallback) is the expensive part
 * of the analysis. Callers that detect per voice slice afterwards pass
 * `detectRehearsalMarks: false` so each page image is analysed once.
 */
export async function clean(
  input: string | Buffer,
  options: CleanOptions = {},
): Promise<CleanResult> {
  const detectMarks = options.detectRehearsalMarks ?? true
  const context = options.context ?? {}
  const metadata = await sharp(input).metadata()
  const originalWidth = metadata.width ?? 0
  const originalHeight = metadata.height ?? 0

  const getOriginalBuffer = () =>
    typeof input === "string" ? readFile(input) : Promise.resolve(input)

  if (originalWidth === 0 || originalHeight === 0) {
    return {
      outputBuffer: await getOriginalBuffer(),
      analysis: {
        crop: { left: 0, top: 0, width: 0, height: 0 },
        isBlank: true,
        bleedZones: [],
        staffSystemCount: 0,
        hasFinalBarline: false,
        rehearsalMarks: [],
      },
    }
  }

  // Downscale for analysis
  const scale = Math.min(1, ANALYSIS_WIDTH / originalWidth)
  const analysisWidth = Math.round(originalWidth * scale)
  const analysisHeight = Math.round(originalHeight * scale)

  const downscaledBuf = await sharp(input)
    .resize(analysisWidth, analysisHeight, { fit: "fill" })
    .grayscale()
    .png()
    .toBuffer()

  // Check for blank page via pixel standard deviation
  const stats = await sharp(downscaledBuf).stats()
  const stdev = stats.channels[0].stdev
  if (stdev < BLANK_STDEV_THRESHOLD) {
    return {
      outputBuffer: await getOriginalBuffer(),
      analysis: {
        crop: { left: 0, top: 0, width: analysisWidth, height: analysisHeight },
        isBlank: true,
        bleedZones: [],
        staffSystemCount: 0,
        hasFinalBarline: false,
        rehearsalMarks: [],
      },
    }
  }

  // Extract single-channel grayscale for analysis
  const { data: rawData, info: rawInfo } = await sharp(downscaledBuf)
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true })
  const gray = new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.length)
  const w = rawInfo.width
  const h = rawInfo.height

  // Compute crop, leave out a paper-edge line outside the content, detect
  // bleed, then trim residual stack-shadow.
  const { crop: rawCrop } = computeCropWithProfiles(gray, w, h)
  const lineCrop = trimEdgeLines(gray, w, h, rawCrop)
  const { crop: bleedCrop, zones: bleedZones } = detectBleed(gray, w, h, lineCrop)
  const crop = trimShadowEdges(gray, w, h, bleedCrop)

  const analysis: CleanAnalysis = {
    crop,
    isBlank: false,
    bleedZones,
    staffSystemCount: 0,
    hasFinalBarline: false,
    rehearsalMarks: [],
  }

  // Apply transforms on full-res image; read original on error or no-op
  let outputBuffer: Buffer
  try {
    const transformed = await applyTransforms(
      input,
      analysis,
      originalWidth,
      originalHeight,
      analysisWidth,
      analysisHeight,
    )
    outputBuffer = transformed ?? await getOriginalBuffer()
  } catch {
    outputBuffer = await getOriginalBuffer()
  }

  // Count staff systems and look for a final barline on the cleaned buffer.
  // Together these let the UI judge per-voice structural completeness even
  // when page counts vary between voices (e.g. piccolo on one sheet vs
  // clarinet on two): staff count gauges "how much music", final barline
  // confirms "the ending is present".
  // Rehearsal marks are skipped when the caller detects them per slice; the
  // analysis then says null (not analysed) until the caller fills it in.
  const [staffSystemCount, finalBarline, rehearsalMarks] = await Promise.all([
    countStaffSystems(outputBuffer).catch(() => 0),
    detectFinalBarline(outputBuffer).catch(() => ({ hasFinalBarline: false })),
    // null marks = "no detector could analyse the page", which downstream
    // reads as unknown — distinct from [] ("page has no letters").
    detectMarks
      ? detectRehearsalMarks(outputBuffer, context).catch((): { marks: null } => ({ marks: null }))
      : Promise.resolve<{ marks: null }>({ marks: null }),
  ])
  analysis.staffSystemCount = staffSystemCount
  analysis.hasFinalBarline = finalBarline.hasFinalBarline
  analysis.rehearsalMarks = rehearsalMarks.marks

  return { outputBuffer, analysis }
}
