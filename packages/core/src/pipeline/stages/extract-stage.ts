import sharp from "sharp"
import { scannerLabel } from "./scanner-label.js"
import { hasSoftStaffLines } from "./scan-focus.js"
import type { Clef, MarginLine, TurnedLine } from "@notegruva/parser"
import type { OcrProvider } from "@notegruva/ocr"
import type { VlmProvider } from "@notegruva/vlm"
import { detectWithPaddle } from "@notegruva/ocr"
import type { PaddleLine } from "@notegruva/ocr"
import { detectWithVision } from "../../vlm-tasks/index.js"
import { detectMusicalSymbols } from "@notegruva/ocr"
import { projectionProfile } from "@notegruva/image"
import { computeDHash } from "@notegruva/image"
import { detectPhotoRegions, getImageOps, maskPhotoRegions, measureStaffWidth } from "@notegruva/image"
import { timed, type TimingContext } from "@notegruva/telemetry"
import type { ImageType } from "../../clean/types.js"
import { readMarginLines } from "./margin-lines.js"
import { readTurnedLines } from "./turned-lines.js"

function lineHeight(box: number[][]): number {
  // box is 4 corners: [top-left, top-right, bottom-right, bottom-left]
  const leftH = Math.abs(box[3][1] - box[0][1])
  const rightH = Math.abs(box[2][1] - box[1][1])
  return (leftH + rightH) / 2
}

function lineCenterY(box: number[][]): number {
  // Average of top-left Y and bottom-left Y
  return (box[0][1] + box[3][1]) / 2
}

function lineCenterX(box: number[][]): number {
  // Average of top-left X and top-right X
  return (box[0][0] + box[1][0]) / 2
}

/** Where a line stands across the page, from its box. Nothing without one. */
function acrossPage(box: number[][] | undefined, scale = 1): Pick<OcrLine, "centerX" | "left" | "right"> {
  if (!box) return {}
  return {
    centerX: lineCenterX(box) * scale,
    left: Math.min(box[0][0], box[3][0]) * scale,
    right: Math.max(box[1][0], box[2][0]) * scale,
  }
}

/**
 * Longest common substring length between two strings (case-insensitive).
 * Used for fuzzy matching between Vision and Paddle OCR lines.
 */
function lcsLength(a: string, b: string): number {
  const al = a.toLowerCase()
  const bl = b.toLowerCase()
  let max = 0
  const dp = new Uint16Array((bl.length + 1))
  for (let i = 0; i < al.length; i++) {
    for (let j = bl.length; j >= 1; j--) {
      if (al[i] === bl[j - 1]) {
        dp[j] = dp[j - 1] + 1
        if (dp[j] > max) max = dp[j]
      } else {
        dp[j] = 0
      }
    }
  }
  return max
}

export interface OcrLine {
  text: string
  height: number
  centerY: number
  /** Horizontal center of the line's bounding box (page pixels). Present on
   *  Paddle-sourced lines; absent on Vision-only lines and on results
   *  persisted before this field existed. Normalize against `pageWidth` to
   *  tell a left-margin part label from a centered title — the distinction
   *  multi-song suite pages need. */
  centerX?: number
  /** Where the line starts and ends (page pixels), on the same lines as
   *  `centerX`. Absent on results stored before 2026-12-11. */
  left?: number
  right?: number
}

export interface MusicRegion {
  /** Top of region as fraction of page height (0.0 = top, 1.0 = bottom) */
  topFrac: number
  /** Bottom of region as fraction of page height */
  bottomFrac: number
}

export interface ExtractStageInput {
  /** Optional scanner mask crop. Local label rescue only, never sent to Vision. */
  foregroundHeader?: Buffer
  /** Cleaned image as a PNG buffer (from the clean stage result). */
  cleanedBuffer: Buffer
  /** Page classification from the orient stage. When "cover", PaddleOCR is
   *  prone to returning garbage (light grey italic serif text inside a photo
   *  collage gets misread as fragments of the rotated handwriting in the
   *  thumbnails). The extract stage uses this hint to fall back to Vision OCR
   *  (a vision model on our own machines, when one is installed) whenever
   *  Paddle's output looks too thin to be the real page text. */
  imageType?: ImageType
  /** Optional OCR provider override. Defaults to the Paddle workhorse
   *  (`detectWithPaddle`). Used by tests and future per-run provider selection;
   *  the web/CLI callers pass nothing, preserving today's behavior. */
  ocr?: OcrProvider
  /** Optional VLM provider override for the Vision OCR fallback. Defaults to
   *  the `VLM_PROVIDER` registry selection. */
  vlm?: VlmProvider
  /** Optional attribution for the timing events this stage emits (OCR
   *  sub-passes, photo detection, dHash, …). Identifiers flow through to the
   *  active metrics sink so per-pass durations can be grouped by note set /
   *  file / page. Absent in tests, where the sink defaults to no-op. */
  context?: { noteSetId?: string; fileId?: string; pageNumber?: number }
}

export type SymbolDetectionSource = "template" | "vision" | "none"

export interface ExtractStageOutput {
  ocrText: string
  lines: OcrLine[]
  /** Denoised OCR lines before spatial filtering (music-region exclusion,
   *  bottom-half removal, annotation truncation). Used downstream for
   *  instrument matching on conductor-score / overview pages where instrument
   *  labels sit inside detected music regions. */
  rawLines: OcrLine[]
  pageHeight: number
  /** Rightmost OCR box extent (page pixels). 0 when OCR found nothing.
   *  Denominator for normalizing per-line `centerX`. */
  pageWidth?: number
  /** The size of the image that was read. `pageWidth` and `pageHeight` are only
   *  how far text reaches. Absent on results stored before 2026-12-11. */
  imageWidth?: number
  imageHeight?: number
  /** How clef/key symbols were detected: template matching, Vision AI, or not at all */
  symbolSource: SymbolDetectionSource
  /** Clef identified from the first staff system via template matching. Used as
   *  a fallback hint for the parser when the OCR text alone can't disambiguate
   *  clef (e.g. the tiny header glyph next to "Baritone" was lost or misread). */
  detectedClef?: Clef
  /** Y-ranges of detected staff systems, normalized to [0, 1] fraction of page height */
  musicRegions: MusicRegion[]
  /** 64-bit dHash of the cleaned image, hex-encoded. Used by dedupe to compare images
   *  without re-fetching the original buffer. Computed from the lossless cleaned PNG
   *  for stable, reproducible results. */
  imageHash: string
  softStaffLines?: boolean
  /** Median length of the page's staves as a share of the page width, or
   *  null when no staves are found. Pages of one print have the same staff
   *  width: *Matching by music* picks its candidates by it. */
  staffWidth: number | null
  /** Whether a dual-resolution OCR pass was used for rawLines. When false or
   *  absent, rawLines may lack small text from dense pages (conductor scores). */
  ocrUpscaled?: boolean
  /** Number of photographic regions that were masked out before OCR ran.
   *  Zero on plain sheet music; nonzero on photo-collage covers where
   *  embedded photos were painted white so OCR ignores text-shaped artifacts
   *  inside them (handwritten document seals, captions, etc.). */
  photoRegionsMasked?: number
  /** Text OCR read in the page's side margins, turned upright
   *  (`readMarginLines`): what runs up the edge, such as the order line a
   *  sheet-music store prints on every page it sells ("Ordrenummer
   *  000049457 <buyer> <email> ..."). Kept as read; `marginFingerprints` in
   *  @notegruva/parser reads the order number from it. Empty when the margins
   *  hold no text, absent when they were not read. */
  marginLines?: MarginLine[]
  /** Text OCR read with the page turned 90°, -90° and 180°
   *  (`readTurnedLines`), such as staff labels printed on their side. Kept
   *  apart from `rawLines`: on a page without such text the turned passes
   *  read the music as letters. Absent when they were not read. */
  turnedLines?: TurnedLine[]
}

/**
 * Merge Vision OCR lines with PaddleOCR bounding-box data.
 * For each Vision line, find the best-matching Paddle line by text similarity
 * and carry over height/centerY. Unmatched lines get estimated metrics.
 */
function mergeVisionWithPaddle(
  visionText: string,
  paddleLines: OcrLine[],
  pageHeight: number,
): OcrLine[] {
  const visionLines = visionText.split("\n").filter((l) => l.trim().length > 0)
  if (visionLines.length === 0) return paddleLines

  const avgHeight =
    paddleLines.length > 0
      ? paddleLines.reduce((sum, l) => sum + l.height, 0) / paddleLines.length
      : 30
  const used = new Set<number>()

  return visionLines.map((vLine, vi) => {
    // Strip symbol tokens for matching against Paddle text
    const stripped = vLine.replace(/\[[\w:-]+\]/g, "").trim()

    let bestIdx = -1
    let bestScore = 0
    for (let pi = 0; pi < paddleLines.length; pi++) {
      if (used.has(pi)) continue
      const score = lcsLength(stripped, paddleLines[pi].text)
      if (score > bestScore) {
        bestScore = score
        bestIdx = pi
      }
    }

    // Require at least 3 characters of overlap to consider it a match
    if (bestIdx >= 0 && bestScore >= 3) {
      used.add(bestIdx)
      return {
        text: vLine,
        height: paddleLines[bestIdx].height,
        centerY: paddleLines[bestIdx].centerY,
        ...(paddleLines[bestIdx].centerX !== undefined
          ? {
              centerX: paddleLines[bestIdx].centerX,
              left: paddleLines[bestIdx].left,
              right: paddleLines[bestIdx].right,
            }
          : {}),
      }
    }

    // No match — estimate position sequentially
    return {
      text: vLine,
      height: avgHeight,
      centerY: pageHeight > 0 ? (pageHeight * (vi + 1)) / (visionLines.length + 1) : vi * avgHeight,
    }
  })
}

/** Build OcrLine[] from Vision text alone — used when Paddle output is garbage
 *  and merging would attach wrong heights to real lines. Heights default to a
 *  uniform value so the title selector falls back to first-line ordering. */
function buildLinesFromVisionOnly(visionText: string, pageHeight: number): OcrLine[] {
  const lines = visionText.split("\n").map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return []
  const avgHeight = pageHeight > 0 ? pageHeight / 40 : 30
  return lines.map((text, i) => ({
    text,
    height: avgHeight,
    centerY: pageHeight > 0 ? (pageHeight * (i + 1)) / (lines.length + 1) : i * avgHeight,
  }))
}

/** Total alphabetic-letter count across an OCR line array. Used to detect
 *  failed Paddle reads (handwriting fragments, image-thumbnail misreads). */
function countAlphabeticChars(lines: OcrLine[]): number {
  let n = 0
  for (const l of lines) {
    for (const ch of l.text) {
      if (/\p{L}/u.test(ch)) n++
    }
  }
  return n
}


const MUSIC_ANALYSIS_WIDTH = 800

/** Shortest unbroken run of dark pixels, as a share of the page width, that
 *  counts as a staff line in `detectMusicRegions` (48 px at 800 px width). */
const STAFF_LINE_MIN_RUN_FRAC = 0.06

/** How far above its top staff line a staff system is taken to start (notes
 *  on ledger lines, stems), in px at 800 px width: about three staff spaces. */
const STAFF_TOP_ALLOWANCE = 24

/** The first row in [top, bottom) with `minRun` dark pixels in a row, or -1. */
function firstLongDarkRun(gray: Uint8Array, w: number, top: number, bottom: number, minRun: number): number {
  for (let y = top; y < bottom; y++) {
    let run = 0
    for (let x = 0; x < w; x++) {
      run = gray[y * w + x] < 128 ? run + 1 : 0
      if (run >= minRun) return y
    }
  }
  return -1
}

/**
 * Detect music regions by finding staff systems via projection profile.
 *
 * Uses a multi-phase approach:
 * 1. Find rows with significant ink (>5% of width as dark pixels)
 * 2. Tight merge (15px gap) to form individual staff-system candidates
 * 3. Band-count filter (≥3 thin ink bands) plus a staff-line check (one
 *    long unbroken horizontal run of ink) to identify real staff systems
 *    (distinguishes 5-line staves from isolated text lines and text blocks)
 * 4. Block merge (60px gap) to combine adjacent staff systems into
 *    contiguous music blocks — inter-system areas contain notes/rests
 *    that should also be excluded from OCR
 */
export async function detectMusicRegions(imageBuffer: Buffer): Promise<MusicRegion[]> {
  const meta = await sharp(imageBuffer).metadata()
  const origW = meta.width ?? 0
  const origH = meta.height ?? 0
  if (origW === 0 || origH === 0) return []

  const scale = Math.min(1, MUSIC_ANALYSIS_WIDTH / origW)
  const w = Math.round(origW * scale)
  const h = Math.round(origH * scale)

  const grayBuf = await sharp(imageBuffer).resize(w, h).grayscale().raw().toBuffer()
  const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

  const profile = projectionProfile(gray, w, h, 0)

  // Phase 1: find rows with significant ink
  const inkThreshold = w * 0.05
  const isInk = profile.map((v) => v > inkThreshold)

  const bands: Array<{ top: number; bottom: number }> = []
  let inBand = false
  let bandStart = 0
  for (let y = 0; y < h; y++) {
    if (isInk[y] && !inBand) {
      inBand = true
      bandStart = y
    } else if (!isInk[y] && inBand) {
      inBand = false
      bands.push({ top: bandStart, bottom: y })
    }
  }
  if (inBand) {
    bands.push({ top: bandStart, bottom: h })
  }

  // Phase 2: tight merge — group lines within a single staff system
  const STAFF_MERGE_GAP = 15
  const merged: Array<{ top: number; bottom: number }> = []
  for (const band of bands) {
    const prev = merged[merged.length - 1]
    if (prev && band.top - prev.bottom < STAFF_MERGE_GAP) {
      prev.bottom = band.bottom
    } else {
      merged.push({ ...band })
    }
  }

  // Phase 3: keep only groups with ≥3 internal ink bands (staff-line pattern)
  // that hold a staff line. A header block (title, subtitle, credit lines a
  // few pixels apart) also splits into ≥3 thin bands, because the 5% row
  // threshold catches each text line's densest rows. Calling it music dropped
  // the whole header from `lines`: by 2026-11-17 the title of 308 prod pages
  // (94 of that week's printer scans) survived only in `rawLines`. Text has
  // no long unbroken horizontal run (longest seen: 19 px at 800 px width); a
  // staff line has one even when the page is slightly skewed (shortest seen:
  // 105 px). A header printed close above the first staff merges into its
  // group; the group then starts a little above its first staff line
  // instead, so the header stays out of the region.
  const minStaffLineRun = Math.round(w * STAFF_LINE_MIN_RUN_FRAC)
  const staffSystems = merged.flatMap((r) => {
    if (r.bottom - r.top < 20) return []
    let bandCount = 0
    for (const b of bands) {
      if (b.top >= r.top && b.bottom <= r.bottom) bandCount++
    }
    if (bandCount < 3) return []
    const firstStaffLine = firstLongDarkRun(gray, w, r.top, r.bottom, minStaffLineRun)
    if (firstStaffLine < 0) return []
    return [{ top: Math.max(r.top, firstStaffLine - STAFF_TOP_ALLOWANCE), bottom: r.bottom }]
  })

  // Phase 4: merge adjacent systems into contiguous music blocks
  const BLOCK_MERGE_GAP = 60
  const blocks: Array<{ top: number; bottom: number }> = []
  for (const sys of staffSystems) {
    const prev = blocks[blocks.length - 1]
    if (prev && sys.top - prev.bottom < BLOCK_MERGE_GAP) {
      prev.bottom = sys.bottom
    } else {
      blocks.push({ ...sys })
    }
  }

  // Pad each block vertically so stray notes at the edges don't leak into OCR.
  // Top padding is kept small to avoid swallowing header text (title, credits)
  // that sits just above the first staff system — the music noise filter and
  // annotation truncation handle any notes that leak past the boundary.
  const REGION_PAD_TOP = 5
  const REGION_PAD_BOTTOM = 60
  return blocks.map((b) => ({
    topFrac: Math.max(0, (b.top - REGION_PAD_TOP) / h),
    bottomFrac: Math.min(1, (b.bottom + REGION_PAD_BOTTOM) / h),
  }))
}

// ---------------------------------------------------------------------------
// Music-annotation truncation
// ---------------------------------------------------------------------------

/**
 * Italian tempo/expression terms that signal the start of actual music notation.
 * Matched as whole words (case-insensitive) so "piano" (instrument) is never hit.
 */
const MUSIC_ANNOTATION_TERMS = [
  // Tempo
  "largo", "larghetto", "lento", "adagio", "andante", "andantino",
  "moderato", "allegretto", "allegro", "vivace", "presto", "prestissimo",
  // Style / expression
  "maestoso", "grazioso", "sostenuto", "cantabile", "espressivo",
  "dolce", "marcato", "religioso",
  // Compound tempo
  "con brio", "con moto", "con fuoco", "con spirito", "tempo di",
  // Direction
  "allargando", "rallentando", "ritardando", "accelerando",
]

const MUSIC_ANNOTATION_RE = new RegExp(
  `\\b(?:${MUSIC_ANNOTATION_TERMS.join("|")})\\b`,
  "i",
)

/**
 * Truncate OCR lines at the first musical annotation term, keeping only the
 * metadata header (title, instrument, credits) that precedes it.
 *
 * If the annotation appears on the very first line (no metadata before it),
 * it is skipped — the page likely starts with music and has no header.
 */
export function truncateAtMusicAnnotations(lines: OcrLine[]): OcrLine[] {
  if (lines.length <= 1) return lines

  for (let i = 0; i < lines.length; i++) {
    if (MUSIC_ANNOTATION_RE.test(lines[i].text)) {
      if (i > 0) return lines.slice(0, i)
    }
  }

  return lines
}

// ---------------------------------------------------------------------------
// Music-noise filtering — remove OCR lines that are clearly from notation
// ---------------------------------------------------------------------------

/**
 * Dynamic markings, articulations, and other short musical terms that OCR
 * picks up from the notation area. Matched as exact (case-insensitive)
 * after trimming whitespace.
 */
const MUSIC_NOISE_TERMS = new Set([
  // Dynamics
  "f", "ff", "fff", "mf", "mp", "p", "pp", "ppp", "fp", "sfz", "sf", "fz",
  // Directions
  "rit", "rit.", "cresc", "cresc.", "dim", "dim.", "decresc", "decresc.",
  "molto rit", "molto rit.", "poco rit", "poco rit.",
  "a tempo", "d.c.", "d.s.", "dal segno", "da capo", "fine", "coda",
  "pizz", "pizz.", "arco",
])

/**
 * Returns true if a line looks like OCR noise from musical notation:
 * dynamic markings, bare rehearsal numbers, or short non-word fragments.
 */
export function isMusicNoiseLine(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length === 0) return true

  // Known musical terms (exact match, case-insensitive)
  if (MUSIC_NOISE_TERMS.has(trimmed.toLowerCase())) return true

  // Bare numbers (rehearsal marks: "10", "35", "92")
  if (/^\d+$/.test(trimmed)) return true

  // Single characters without vowels — likely OCR fragments from notation
  // (e.g., note names, stray digits). 2-char strings like "Bb" are legitimate.
  if (trimmed.length === 1 && !/[aeiouyæøå]/i.test(trimmed)) return true

  return false
}

/**
 * Remove lines that are clearly musical notation noise (dynamics, rehearsal
 * numbers, short fragments). Applied after music-region filtering to catch
 * artifacts that leak past the region boundaries.
 */
export function filterMusicNoiseLines(lines: OcrLine[]): OcrLine[] {
  return lines.filter((line) => !isMusicNoiseLine(line.text))
}

function filterMusicRegionLines(
  lines: OcrLine[],
  pageHeight: number,
  regions: MusicRegion[],
): OcrLine[] {
  if (pageHeight <= 0 || regions.length === 0) return lines
  return lines.filter((line) => {
    const normalizedY = line.centerY / pageHeight
    return !regions.some((r) => normalizedY >= r.topFrac && normalizedY <= r.bottomFrac)
  })
}

/**
 * When music regions are detected, keep only lines from the top half of the
 * page. On sheet music the metadata header (instrument, title, composer,
 * arranger) is always at the top; the bottom half contains only notation
 * and footer noise (copyright, ISMN) that hurts OCR consistency.
 */
function filterBottomHalf(
  lines: OcrLine[],
  pageHeight: number,
  hasMusicRegions: boolean,
): OcrLine[] {
  if (!hasMusicRegions || pageHeight <= 0) return lines
  const cutoff = pageHeight / 2
  return lines.filter((line) => line.centerY < cutoff)
}

/**
 * The header lines of a page (`lines`; joined, its `ocrText`) from everything
 * OCR read (`rawLines`) and the page's music regions: lines outside the
 * music, in the top half when the page has music, without notation noise, up
 * to the first tempo word. Exported so a backfill can rebuild stored pages'
 * text after a change to `detectMusicRegions` without running OCR again
 * (`apps/web/scripts/backfill-header-lines.mts`).
 */
export function headerLines(rawLines: OcrLine[], pageHeight: number, regions: MusicRegion[]): OcrLine[] {
  const filtered = filterMusicRegionLines(rawLines, pageHeight, regions)
  const topHalf = filterBottomHalf(filtered, pageHeight, regions.length > 0)
  return truncateAtMusicAnnotations(filterMusicNoiseLines(topHalf))
}

/** Quick check whether a line contains a plausible instrument keyword. */
const INSTRUMENT_HINT = /\b(?:flute|oboe|bassoon|clarinet|cl\.|sax|trumpet|tpt\.|cornet|horn|hom|trombone|tbn\.|tuba|bass|baritone|euphonium|timpani|percussion|perc\.|bells|mallets|drums|piccolo|xylophone|vibraphone|marimba|piano|organ|harp|rumpet|flugelhorn|snare|cymbal)\b/i

/**
 * Merge OCR lines from two resolution passes.  For each original line, find
 * the closest secondary-pass line at a similar Y position whose text also
 * overlaps meaningfully (same line across passes, just re-recognized):
 * - If the original already matches an instrument keyword, keep it (known good).
 * - Otherwise, replace with the secondary version (tuned resolution for small text).
 *
 * The text-overlap requirement prevents cross-column false matches on dense
 * multi-column overview pages, where different-column lines can share a Y band
 * and would otherwise collapse into one line, dropping real content.
 *
 * Original lines with no secondary match are kept; unmatched secondary lines
 * are added (new detections the original resolution missed entirely).
 */
export function mergeRawLines(original: OcrLine[], secondary: OcrLine[]): OcrLine[] {
  const result: OcrLine[] = []
  const usedSecondary = new Set<number>()

  for (const orig of original) {
    let bestIdx = -1
    let bestOverlap = -1
    let bestDist = Infinity
    for (let i = 0; i < secondary.length; i++) {
      if (usedSecondary.has(i)) continue
      const dist = Math.abs(orig.centerY - secondary[i].centerY)
      const threshold = Math.max(orig.height, secondary[i].height) * 1.5
      if (dist >= threshold) continue
      if (!linesShareText(orig.text, secondary[i].text)) continue
      const overlap = lcsLength(orig.text, secondary[i].text)
      // Prefer the candidate with the strongest text match. On dense
      // multi-column overview pages two passes can place the same line at
      // slightly different Y, and a true match three columns over at near-
      // identical Y will look "closer" by Y alone — but its text overlap
      // with the wrong column is weak (just enough to pass linesShareText).
      // Scoring by overlap first, Y distance as tiebreak, prevents the
      // merge from cross-matching adjacent-column rows.
      if (overlap > bestOverlap || (overlap === bestOverlap && dist < bestDist)) {
        bestOverlap = overlap
        bestDist = dist
        bestIdx = i
      }
    }

    if (bestIdx >= 0) {
      usedSecondary.add(bestIdx)
      if (INSTRUMENT_HINT.test(orig.text)) {
        result.push(orig)
      } else {
        result.push(secondary[bestIdx])
      }
    } else {
      result.push(orig)
    }
  }

  for (let i = 0; i < secondary.length; i++) {
    if (!usedSecondary.has(i)) {
      result.push(secondary[i])
    }
  }

  return result.sort((a, b) => a.centerY - b.centerY)
}

/**
 * Two OCR readings of the same line across passes share substantial text
 * even when confidence or casing differs. We require a longest-common-
 * substring of at least 3 chars AND covering ≥30% of the shorter string —
 * enough to tolerate OCR noise (e.g. "1st" vs "lst") but reject cross-column
 * coincidences like "5 Basses" vs "3-3rd Bb Cornet".
 */
function linesShareText(a: string, b: string): boolean {
  const la = a.trim().length
  const lb = b.trim().length
  if (la === 0 || lb === 0) return false
  const overlap = lcsLength(a, b)
  if (overlap < 3) return false
  const minLen = Math.min(la, lb)
  return overlap >= Math.max(3, Math.ceil(minLen * 0.3))
}

/**
 * Target width(s) for the secondary OCR pass. Prod cleaned scans are ~3100px,
 * so the base pass already OCRs at full resolution; a secondary pass at a
 * *lower* width gives PaddleOCR a different scale that occasionally reads
 * stylized text the full-res pass misses (e.g. a cover's serif subtitle).
 *
 * This was [1800, 2400] — two downscale passes per page — but a base-vs-secondary
 * sweep over real fixtures showed the second pass is pure redundancy: the base
 * pass's `rawLines` already carry the sheet-page metadata (instrument labels,
 * arranger, title) the downscales were meant to rescue, and the one genuine win
 * (a cover subtitle the full-res base missed) was recovered by *either* single
 * pass. So we keep one — 2400, the higher-fidelity of the two, least likely to
 * drop small text — halving the `ocr.secondary` cost (~5.9s/page) at no measured
 * accuracy cost. See docs/spec.md "Secondary OCR".
 */
const SECONDARY_OCR_WIDTHS = [2400]
/** Minimum distance from any target (as a ratio) to justify a pass. */
const SECONDARY_OCR_MIN_RATIO = 0.15

/**
 * Run PaddleOCR on the given image buffer.
 * Always runs fresh OCR rather than reusing orient-stage precomputed lines,
 * because the orient stage runs at 1600px width — too low for quality text
 * extraction on the full-resolution cleaned image.
 */
async function resolvePaddleLines(
  buffer: Buffer,
  runOcr: (input: Buffer) => Promise<PaddleLine[]>,
): Promise<PaddleLine[]> {
  return await runOcr(buffer)
}

/**
 * Run additional OCR passes at different resolutions for instrument label
 * detection.  Returns an array of PaddleLine arrays — one per target width
 * that differs enough from the original to be worth trying.
 */
async function resolveSecondaryPaddlePasses(
  buffer: Buffer,
  runOcr: (input: Buffer) => Promise<PaddleLine[]>,
): Promise<PaddleLine[][]> {
  const sharpMod = await import("sharp")
  const sharpFn = sharpMod.default
  const meta = await sharpFn(buffer).metadata()
  if (!meta.width) return []

  const targets = SECONDARY_OCR_WIDTHS.filter((target) => {
    const ratio = Math.abs(meta.width! - target) / meta.width!
    return ratio >= SECONDARY_OCR_MIN_RATIO
  })
  if (targets.length === 0) return []

  const passes = await Promise.all(
    targets.map(async (target) => {
      const resized = await sharpFn(buffer)
        .resize({ width: target })
        .png()
        .toBuffer()
      return runOcr(resized)
    }),
  )
  return passes
}

/**
 * Threshold above which photo masking is auto-enabled. Pages with at least
 * this fraction of their area covered by detected photographic regions get
 * masked before OCR. The threshold is high enough to leave plain sheet music
 * (which can have a small saturated stamp/logo) untouched.
 */
const PHOTO_MASK_COVERAGE_THRESHOLD = 0.08

/**
 * Upper bound: when photo regions cover this much of the page, the entire page
 * is essentially illustration (full-cover watercolor, full-bleed photograph)
 * and the title text is overlaid on top of it. Masking those regions paints
 * the title white too, leaving OCR with nothing to read. Skip masking in this
 * case — Paddle handles dark text on a coloured background fine.
 */
const PHOTO_MASK_COVERAGE_CEILING = 0.5

/**
 * The parts of extract's result that older pages lack, read from the cleaned
 * page: the margin text with its places, and the image's size. Throws when the
 * page cannot be read. For `pnpm ops read-margins`.
 */
export async function readPageMargins(
  page: Buffer,
  runOcr: (input: Buffer) => Promise<PaddleLine[]> = detectWithPaddle,
): Promise<Required<Pick<ExtractStageOutput, "marginLines" | "imageWidth" | "imageHeight">>> {
  const { width, height } = await getImageOps().metadata(page)
  return { marginLines: await readMarginLines(page, runOcr), imageWidth: width, imageHeight: height }
}

/**
 * Extract stage: OCR the cleaned image and return raw line data.
 * Parsing is deferred to the note-set-level parse stage.
 */
export async function executeExtractStage(
  input: ExtractStageInput,
): Promise<ExtractStageOutput> {
  // Per-pass timing attribution. `timed()` records to the active metrics sink
  // (no-op unless an app installs one), so this is free in tests.
  const tctx = (stage: string, detail?: Record<string, unknown>): TimingContext => ({
    stage,
    noteSetId: input.context?.noteSetId,
    fileId: input.context?.fileId,
    pageNumber: input.context?.pageNumber,
    ...(detail ? { detail } : {}),
  })

  // Detect photographic regions and, if they cover a meaningful share of the
  // page, paint them white before OCR. This stops Paddle/Vision from picking
  // up text-shaped artifacts inside collage photos (handwriting on document
  // seals, stamped wax letters, captions baked into stock images) and
  // mistaking them for the page's real header text.
  const photoDetection = await timed(tctx("photo-detect"), () =>
    detectPhotoRegions(input.cleanedBuffer),
  )
  const usePhotoMask =
    photoDetection.regions.length > 0 &&
    photoDetection.coverage >= PHOTO_MASK_COVERAGE_THRESHOLD &&
    photoDetection.coverage < PHOTO_MASK_COVERAGE_CEILING
  const ocrBuffer = usePhotoMask
    ? await maskPhotoRegions(input.cleanedBuffer, photoDetection.regions)
    : input.cleanedBuffer

  // Music regions, clef templates, and dHash are computed against the
  // original cleaned buffer — masking would erase staff lines on rare
  // false-positive triggers and break the visual hash for dedupe.
  //
  // Music-region detection is skipped when the page is photo-heavy: a cover
  // page contains no staves, but its dense photo bands look like ink-heavy
  // rows to the projection-profile detector and trigger false positives
  // that then drop the title via the bottom-half filter. We treat both an
  // explicit cover hint from the orient stage and a photo-mask trigger as
  // equivalent signals that this is not sheet music.
  const skipMusicRegions = input.imageType === "cover" || usePhotoMask
  // Default to the Paddle workhorse; an injected OcrProvider (tests / per-run
  // override) replaces it without changing any other behavior.
  const runOcr: (b: Buffer) => Promise<PaddleLine[]> =
    input.ocr ? (b) => input.ocr!.detect(b) : detectWithPaddle
  const [paddleLines, secondaryPasses, templateDetection, musicRegions, imageHash, marginLines, turnedLines, staffWidth, softStaffLines, imageSize] = await Promise.all([
    timed(tctx("ocr.paddle-base", { masked: usePhotoMask }), () => resolvePaddleLines(ocrBuffer, runOcr)),
    timed(tctx("ocr.secondary"), () => resolveSecondaryPaddlePasses(ocrBuffer, runOcr)),
    timed(tctx("symbol.template"), () => detectMusicalSymbols(input.cleanedBuffer).catch(() => null)),
    skipMusicRegions
      ? Promise.resolve([] as MusicRegion[])
      : timed(tctx("music-regions"), () => detectMusicRegions(input.cleanedBuffer)),
    timed(tctx("dhash"), () => computeDHash(input.cleanedBuffer).then((h) => h.toString(16))),
    // Missed margin text costs nothing but a tie between pages, so a
    // failure here never fails the page.
    timed(tctx("ocr.margin"), () => readMarginLines(input.cleanedBuffer, runOcr).catch((): null => null)),
    // Missed turned text only keeps a score with labels on their side from
    // being known as one, so a failure here never fails the page.
    timed(tctx("ocr.turned"), () => readTurnedLines(input.cleanedBuffer, runOcr).catch((): null => null)),
    // A missing staff width only keeps the page out of music matching, so a
    // failure here never fails the page either.
    timed(tctx("staff-width"), () => measureStaffWidth(input.cleanedBuffer).catch(() => null)),
    timed(tctx("scan-focus"), () => hasSoftStaffLines(input.cleanedBuffer).catch(() => false)),
    getImageOps().metadata(input.cleanedBuffer).catch(() => null),
  ])
  const marginMeta = {
    // An empty list says the margins were read. A result without it is from
    // before they were stored, or the read failed (`pnpm ops read-margins`).
    ...(marginLines ? { marginLines } : {}),
    ...(turnedLines ? { turnedLines } : {}),
    ...(imageSize ? { imageWidth: imageSize.width, imageHeight: imageSize.height } : {}),
  }

  const basePaddleOcrLines: OcrLine[] = paddleLines.map((l) => ({
    text: l.text,
    height: l.box ? lineHeight(l.box) : 0,
    centerY: l.box ? lineCenterY(l.box) : 0,
    ...acrossPage(l.box),
  }))
  const pageHeight = paddleLines.reduce(
    (max, l) => (l.box ? Math.max(max, l.box[2][1], l.box[3][1]) : max),
    0,
  )
  const pageWidth = paddleLines.reduce(
    (max, l) => (l.box ? Math.max(max, l.box[1][0], l.box[2][0]) : max),
    0,
  )

  // Build rawLines from secondary OCR passes when available — different
  // resolutions read different text on dense conductor scores.  Merge all
  // passes progressively, with coordinates normalised to original space.
  let mergedSecondaryRawLines: OcrLine[] | undefined
  for (const pass of secondaryPasses) {
    const passPageHeight = pass.reduce(
      (max, l) => (l.box ? Math.max(max, l.box[2][1], l.box[3][1]) : max),
      0,
    )
    const passPageWidth = pass.reduce(
      (max, l) => (l.box ? Math.max(max, l.box[1][0], l.box[2][0]) : max),
      0,
    )
    const scale = pageHeight > 0 && passPageHeight > 0 ? pageHeight / passPageHeight : 1
    const scaleX = pageWidth > 0 && passPageWidth > 0 ? pageWidth / passPageWidth : 1
    const passLines = filterMusicNoiseLines(
      pass.map((l) => ({
        text: l.text,
        height: l.box ? lineHeight(l.box) * scale : 0,
        centerY: l.box ? lineCenterY(l.box) * scale : 0,
        ...acrossPage(l.box, scaleX),
      })),
    )
    mergedSecondaryRawLines = mergedSecondaryRawLines
      ? mergeRawLines(mergedSecondaryRawLines, passLines)
      : passLines
  }

  // Promote the template-detected clef to an output field when the detection
  // is confident. Downstream parsing uses it as a fallback when the OCR'd
  // header text lacks clef info (tiny header glyph lost or misread).
  const detectedClef: Clef | undefined =
    templateDetection?.confident && templateDetection.clef
      ? templateDetection.clef.clef
      : undefined

  // Vision OCR as a cover-page fallback when PaddleOCR returns
  // suspiciously little text. Light-grey italic serif text
  // on cover pages (esp. inside photo collages) often defeats Paddle, leaving
  // the title and credits unreadable downstream. A real cover carries dozens
  // of letters across title + subtitle + credits; far less than that signals
  // misreads from photo-thumbnail handwriting rather than the actual page.
  //
  // Photo-masked covers also go through Vision: even when Paddle clears the
  // alphabetic-char bar, it tends to drop Norwegian special characters
  // (`går` → `gar`) and split a single typeset title across two physical
  // lines that the downstream LLM doesn't always rejoin. Vision handles
  // both cleanly on the masked image.
  const paddleLooksThinForCover =
    input.imageType === "cover" && countAlphabeticChars(basePaddleOcrLines) < 40
  const photoMaskedCover = usePhotoMask && input.imageType === "cover"
  const photoMaskMeta = usePhotoMask
    ? { photoRegionsMasked: photoDetection.regions.length }
    : {}

  // The vision model is one on our own machines (`@notegruva/vlm`): a page
  // never goes to a model vendor. None is installed, so today this answers
  // null and Paddle's reading stands.
  if (paddleLooksThinForCover || photoMaskedCover) {
    const visionText = await timed(tctx("ocr.vision"), () =>
      detectWithVision(ocrBuffer, input.vlm, input.context),
    ).catch(() => null)
    if (visionText) {
      // When Paddle output is garbage (cover-fallback path) we can't trust
      // its bounding boxes — building line metrics from Vision text alone
      // avoids attaching wrong heights to real lines. The photo-masked-cover
      // path keeps the Paddle merge: it has reliable boxes after masking and
      // we want to preserve them for downstream layout heuristics.
      const useVisionOnly = paddleLooksThinForCover && !photoMaskedCover
      const mergedLines = useVisionOnly
        ? buildLinesFromVisionOnly(visionText, pageHeight)
        : mergeVisionWithPaddle(visionText, basePaddleOcrLines, pageHeight)
      const visionRawLines = filterMusicNoiseLines(mergedLines)
      // Cross-resolution Paddle merging is tuned for sheet-music conductor
      // scores: it replaces a coarse-resolution Paddle reading with the
      // finer-resolution Paddle reading whenever the original line doesn't
      // contain an instrument keyword. On covers we don't want that — Vision
      // OCR is the gold standard for serif typography and special characters
      // like `å`, and folding in a different-resolution Paddle pass would
      // overwrite "GÅR" with the misread "GAR" that Vision just fixed.
      const rawLines =
        useVisionOnly || photoMaskedCover || !mergedSecondaryRawLines
          ? visionRawLines
          : mergeRawLines(visionRawLines, mergedSecondaryRawLines)
      const truncated = headerLines(rawLines, pageHeight, musicRegions)
      const ocrText = truncated.map((l) => l.text).join("\n")
      return { ocrText, lines: truncated, rawLines, pageHeight, pageWidth, symbolSource: "vision", ...(detectedClef ? { detectedClef } : {}), musicRegions, imageHash, softStaffLines, staffWidth, ocrUpscaled: !!mergedSecondaryRawLines, ...photoMaskMeta, ...marginMeta }
    }
  }

  const symbolSource: SymbolDetectionSource = templateDetection?.confident ? "template" : "none"
  const originalRawLines = filterMusicNoiseLines(basePaddleOcrLines)
  const rawLines = mergedSecondaryRawLines
    ? mergeRawLines(originalRawLines, mergedSecondaryRawLines)
    : originalRawLines
  // Spatial filters (music region, bottom-half, annotation truncation) run on
  // the merged multi-pass baseline, so the title extractor and LLM see the
  // same secondary-pass text corrections that rawLines already benefits from.
  const truncated = headerLines(rawLines, pageHeight, musicRegions)
  if (input.foregroundHeader && input.imageType === "sheet" && musicRegions.length) {
    const label = await scannerLabel(input.foregroundHeader, truncated.map(l => l.text), runOcr)
      .catch(() => undefined)
    if (label?.replace) {
      for (const line of [...truncated, ...rawLines]) {
        if (line.text === label.replace) line.text = label.text
      }
    } else if (label) {
      // No geometry from the uncropped PDF belongs in cleaned-page coordinates.
      const hint = { text: label.text, centerY: 0, height: 0 }
      truncated.unshift(hint)
      rawLines.unshift(hint)
    }
  }
  const ocrText = truncated.map((l) => l.text).join("\n")
  return { ocrText, lines: truncated, rawLines, pageHeight, pageWidth, symbolSource, ...(detectedClef ? { detectedClef } : {}), musicRegions, imageHash, softStaffLines, staffWidth, ocrUpscaled: !!mergedSecondaryRawLines, ...photoMaskMeta, ...marginMeta }
}
