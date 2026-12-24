/**
 * Image cleanup: recover faint scans, otherwise crop and remove bleed.
 *
 * Expects an already-oriented image (from the orient stage).
 * Orchestrates detection on a downscaled version for performance,
 * then applies transforms once on the full-resolution original.
 * Returns an in-memory PNG buffer — no temp files written.
 */

import { readFile } from "node:fs/promises"
import sharp from "sharp"
import type { BleedZone, CleanResult, CleanAnalysis, CleanOptions, CropBox } from "./types.js"
import { computeCropWithProfiles } from "./crop.js"
import { ANALYSIS_WIDTH, enhanceScan, faintAtFullSize, scanCorrection, scanCrop } from "./scan.js"
import { applyTransforms } from "./apply.js"
import { detectImageType } from "./detect-type.js"
import { detectBleed, INK_THRESHOLD, MIN_HEADER_HEIGHT, MIN_INK_PIXELS } from "./detect-bleed.js"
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

  const found = await findPageCrop(input, metadata)
  if (found === null) {
    const scale = Math.min(1, ANALYSIS_WIDTH / originalWidth)
    return {
      outputBuffer: await getOriginalBuffer(),
      analysis: {
        crop: { left: 0, top: 0, width: Math.round(originalWidth * scale), height: Math.round(originalHeight * scale) },
        isBlank: true,
        bleedZones: [],
        staffSystemCount: 0,
        hasFinalBarline: false,
        rehearsalMarks: [],
      },
    }
  }
  const { crop, bleedZones, bands, width: w, height: h } = found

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
    const transformed = bands
      ? await enhanceScan(input, bands, crop, w, h)
      : await applyTransforms(input, analysis, originalWidth, originalHeight, w, h)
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

/** What `clean()` cuts a page down to, before any pixel is changed. */
interface FoundCrop {
  crop: CropBox
  bleedZones: BleedZone[]
  /** Set for a faint scan, which `enhanceScan` straightens and darkens. */
  bands: ReturnType<typeof scanCorrection>
  /** The page in grey at most 800 px wide, which `crop` is measured in. */
  gray: Uint8Array
  width: number
  height: number
}

/** Find the crop of an oriented page and change nothing. Null for a blank page. */
async function findPageCrop(
  input: string | Buffer,
  metadata?: { width?: number; height?: number; channels?: number },
): Promise<FoundCrop | null> {
  const size = metadata ?? await sharp(input).metadata()
  const originalWidth = size.width ?? 0
  const originalHeight = size.height ?? 0
  if (originalWidth === 0 || originalHeight === 0) return null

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
  if (stdev < BLANK_STDEV_THRESHOLD) return null

  // Extract single-channel grayscale for analysis
  const { data: rawData, info: rawInfo } = await sharp(downscaledBuf)
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true })
  const gray = new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.length)
  const w = rawInfo.width
  const h = rawInfo.height

  let bands = scanCorrection(gray, w, h)
  if (bands && (size.channels ?? 0) >= 3) {
    // Check color only for candidates. A pale illustrated cover can also
    // have repeating horizontal lines, and must not become monochrome.
    const rgb = await sharp(input).resize(w, h, { fit: "fill" })
      .removeAlpha().toColourspace("srgb").raw().toBuffer()
    if (detectImageType(rgb, w, h) === "cover") bands = null
  }
  if (bands && !(await faintAtFullSize(input, originalWidth, originalHeight))) bands = null
  const found = bands
    ? { crop: scanCrop(gray, w, h), bleedZones: [] }
    : standardCrop(gray, w, h)
  return { ...found, bands, gray, width: w, height: h }
}

/** Print above a stored page that today's crop would keep. */
export interface CutHeader {
  /** Today's crop of the page, in the same measure as the stored one. */
  crop: CropBox
  /** The first and last row of the print that was cut off. */
  from: number
  to: number
  /** The size in pixels the stored crop gives. A stored image of another size
   *  has been changed since. */
  storedSize: { width: number; height: number }
}

/**
 * Did an earlier crop cut the header off this page? `input` is the page as
 * `clean()` got it (oriented), and `stored` the crop it was cut to then
 * (`clean_analysis.crop`). Null when today's crop keeps no more print at the
 * top: a wider margin alone is no header, and neither is print that the
 * stored crop runs through, since the page still shows it.
 */
export async function findCutHeader(input: string | Buffer, stored: CropBox): Promise<CutHeader | null> {
  const metadata = await sharp(input).metadata()
  const found = await findPageCrop(input, metadata)
  if (found === null) return null
  const { crop, gray, width, height: rowCount } = found
  const rows: number[] = []
  let height = 0
  let tallest = 0
  for (let y = crop.top; y < stored.top; y++) {
    let ink = 0
    for (let x = crop.left; x < crop.left + crop.width; x++) if (gray[y * width + x] < INK_THRESHOLD) ink++
    height = ink >= MIN_INK_PIXELS ? height + 1 : 0
    if (height > 0) rows.push(y)
    tallest = Math.max(tallest, height)
  }
  const to = rows.at(-1)
  if (to === undefined || to === stored.top - 1 || tallest < MIN_HEADER_HEIGHT) return null
  const storedSize = {
    width: Math.round((stored.width * (metadata.width ?? 0)) / width),
    height: Math.round((stored.height * (metadata.height ?? 0)) / rowCount),
  }
  return { crop, from: rows[0], to, storedSize }
}

function standardCrop(gray: Uint8Array, w: number, h: number) {
  const { crop: rawCrop } = computeCropWithProfiles(gray, w, h)
  const lineCrop = trimEdgeLines(gray, w, h, rawCrop)
  const { crop, zones } = detectBleed(gray, w, h, lineCrop)
  return { crop: trimShadowEdges(gray, w, h, crop), bleedZones: zones }
}
