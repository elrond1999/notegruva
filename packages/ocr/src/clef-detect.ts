/**
 * Clef and key signature detection using template matching.
 * Uses NCC template matching as a cheap first pass; the extract stage falls
 * back to Vision (via @notegruva/vlm) only when this detection isn't confident.
 *
 * SVG-generated templates produce lower absolute NCC scores than real
 * engraved templates would, so we use a combination of:
 * - Absolute minimum threshold (to filter non-music pages)
 * - Relative gap between best and second-best match (for classification)
 * - Consensus across multiple staff systems (for confidence)
 */
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { projectionProfile, matchTemplateMultiScale, getImageOps } from "@notegruva/image"

const ANALYSIS_WIDTH = 800
const CLEF_ROI_WIDTH_FRACTION = 0.15
const KEY_ROI_WIDTH_FRACTION = 0.20

/**
 * Confidence thresholds — calibrated for SVG-generated templates.
 * Real engraved clef vs SVG template NCC typically scores 0.35-0.50.
 * Wrong clef type vs SVG template typically scores 0.15-0.30.
 */
const CLEF_MIN_SCORE = 0.20
const CLEF_CONFIDENT_SCORE = 0.10
const KEY_CONFIDENT = 0.5

type ClefType = "treble" | "bass" | "c" | "percussion"

export interface ClefDetection {
  clef: ClefType
  confidence: number
}

export interface KeySignatureDetection {
  key: string
  confidence: number
}

export interface MusicalSymbolDetection {
  clef: ClefDetection | null
  keySignature: KeySignatureDetection | null
  /** True when template detection is confident enough to skip Vision */
  confident: boolean
  /** Staff system Y-ranges at analysis resolution */
  staffSystems: Array<{ top: number; bottom: number }>
  /** Height of the analysis image (for normalizing to fractions) */
  analysisHeight: number
}

const CLEF_TEMPLATES: Array<{ name: ClefType; file: string }> = [
  { name: "treble", file: "treble-clef.png" },
  { name: "bass", file: "bass-clef.png" },
  { name: "c", file: "c-clef.png" },
  { name: "percussion", file: "percussion-clef.png" },
]

const ACCIDENTAL_TEMPLATES = [
  { type: "sharp" as const, file: "sharp-sign.png" },
  { type: "flat" as const, file: "flat-sign.png" },
]

/** Map accidental count → key name. Standard circle of fifths. */
const SHARP_KEYS: Record<number, string> = {
  0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F#", 7: "C#",
}
const FLAT_KEYS: Record<number, string> = {
  0: "C", 1: "F", 2: "Bb", 3: "Eb", 4: "Ab", 5: "Db", 6: "Gb", 7: "Cb",
}

let templateCache: Map<string, Buffer> | null = null

async function loadTemplates(): Promise<Map<string, Buffer>> {
  if (templateCache) return templateCache
  templateCache = new Map()
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "templates")
  const files = [
    ...CLEF_TEMPLATES.map((t) => t.file),
    ...ACCIDENTAL_TEMPLATES.map((t) => t.file),
  ]
  for (const file of files) {
    const buf = await readFile(path.join(dir, file))
    templateCache.set(file, buf)
  }
  return templateCache
}

/**
 * Find staff system regions using horizontal projection profile.
 * Staff lines create sharp peaks in the projection; groups of peaks
 * separated by gaps form staff systems.
 */
function findStaffSystems(
  gray: Uint8Array,
  width: number,
  height: number,
): Array<{ top: number; bottom: number }> {
  const profile = projectionProfile(gray, width, height, 0)

  // Threshold: rows with significant ink (>5% of width)
  const inkThreshold = width * 0.05
  const isInk = profile.map((v) => v > inkThreshold)

  // Find contiguous ink regions (individual staff lines are thin, ~3-7px)
  const regions: Array<{ top: number; bottom: number }> = []
  let inRegion = false
  let regionStart = 0

  for (let y = 0; y < height; y++) {
    if (isInk[y] && !inRegion) {
      inRegion = true
      regionStart = y
    } else if (!isInk[y] && inRegion) {
      inRegion = false
      regions.push({ top: regionStart, bottom: y })
    }
  }
  if (inRegion) {
    regions.push({ top: regionStart, bottom: height })
  }

  // Merge regions with small gaps (staff lines within a system are ~8-15px apart)
  // Use a generous gap tolerance since we want to group entire staff systems
  const merged: Array<{ top: number; bottom: number }> = []
  for (const region of regions) {
    const prev = merged[merged.length - 1]
    if (prev && region.top - prev.bottom < 30) {
      prev.bottom = region.bottom
    } else {
      merged.push({ ...region })
    }
  }

  // Filter: staff systems are at least 40px tall at 800px analysis width
  return merged.filter((r) => r.bottom - r.top >= 40)
}

interface ClefMatchResult {
  name: ClefType
  /** Edge-based NCC score (better discrimination between clef types) */
  edgeScore: number
  /** Grayscale NCC score (higher absolute values, better for confidence) */
  grayScore: number
}

/**
 * Match all clef templates against one staff system's left region.
 * Runs both edge-based and grayscale NCC: edge scores rank which clef wins,
 * grayscale scores determine confidence (edge filtering amplifies scan noise,
 * lowering absolute scores on real scans).
 * Returns sorted by edge score descending.
 *
 * Pads the ROI vertically by the staff height: real engraved treble clefs
 * physically extend above and below the staff lines (curl + descender), and
 * the projection-profile staff box only covers the staff-line region. Without
 * padding, the treble template (30x70) cannot fit at any scale when the staff
 * box is ≤48px — every scale gets rejected by the `tplH > roiHeight` guard
 * in matchTemplateMultiScale — and the bass template (40x44) wins by default
 * on most treble-clef parts.
 */
async function matchClefsInSystem(
  gray: Uint8Array,
  width: number,
  height: number,
  system: { top: number; bottom: number },
  templates: Map<string, Buffer>,
): Promise<ClefMatchResult[]> {
  const clefRoiW = Math.round(width * CLEF_ROI_WIDTH_FRACTION)
  const sysHeight = system.bottom - system.top
  const verticalPad = Math.round(sysHeight * 0.7)
  const roiTop = Math.max(0, system.top - verticalPad)
  const roiBottom = Math.min(height, system.bottom + verticalPad)
  const roiHeight = roiBottom - roiTop

  const results: ClefMatchResult[] = []
  for (const { name, file } of CLEF_TEMPLATES) {
    const tplBuf = templates.get(file)
    if (!tplBuf) continue

    const [edgeMatch, grayMatch] = await Promise.all([
      matchTemplateMultiScale(
        gray, width, height, tplBuf,
        0, roiTop, clefRoiW, roiHeight,
        undefined, true,
      ),
      matchTemplateMultiScale(
        gray, width, height, tplBuf,
        0, roiTop, clefRoiW, roiHeight,
        undefined, false,
      ),
    ])
    results.push({ name, edgeScore: edgeMatch.score, grayScore: grayMatch.score })
  }

  return results.sort((a, b) => b.edgeScore - a.edgeScore)
}

/**
 * Count accidentals in a region using template matching with non-maximum suppression.
 */
async function countAccidentals(
  gray: Uint8Array,
  width: number,
  height: number,
  roiX: number,
  roiY: number,
  roiWidth: number,
  roiHeight: number,
  templates: Map<string, Buffer>,
): Promise<{ type: "sharp" | "flat"; count: number; confidence: number } | null> {
  const results: Array<{
    type: "sharp" | "flat"
    score: number
    x: number
  }> = []

  for (const { type, file } of ACCIDENTAL_TEMPLATES) {
    const tplBuf = templates.get(file)
    if (!tplBuf) continue

    const meta = await getImageOps().metadata(tplBuf)
    const tplW = meta.width || 10
    const stepX = Math.max(tplW - 2, 4)

    for (let startX = roiX; startX + tplW <= roiX + roiWidth; startX += stepX) {
      const windowWidth = Math.min(tplW * 2, roiX + roiWidth - startX)
      const match = await matchTemplateMultiScale(
        gray, width, height, tplBuf,
        startX, roiY, windowWidth, roiHeight,
        [0.8, 1.0, 1.2],
      )
      if (match.score >= KEY_CONFIDENT) {
        results.push({ type, score: match.score, x: match.x })
      }
    }
  }

  if (results.length === 0) return null

  // Non-maximum suppression: remove overlapping detections
  results.sort((a, b) => b.score - a.score)
  const kept: typeof results = []
  for (const r of results) {
    const tooClose = kept.some((k) => Math.abs(k.x - r.x) < 8)
    if (!tooClose) kept.push(r)
  }

  // Check consistency: all should be same type
  const types = new Set(kept.map((r) => r.type))
  if (types.size > 1) return null

  const type = kept[0].type
  const count = kept.length
  const avgConfidence = kept.reduce((s, r) => s + r.score, 0) / kept.length

  return { type, count, confidence: avgConfidence }
}

/**
 * Detect clef and key signature from an image buffer using template matching.
 * Analyzes at 800px width for consistency with the clean pipeline.
 *
 * Strategy: match templates against multiple staff systems and use consensus.
 * A clef is "confident" when the best template consistently wins across
 * systems with a clear gap over the second-best.
 */
export async function detectMusicalSymbols(
  imageBuffer: Buffer,
): Promise<MusicalSymbolDetection> {
  const templates = await loadTemplates()

  // Downscale to analysis width
  const meta = await getImageOps().metadata(imageBuffer)
  const origW = meta.width
  const scale = Math.min(1, ANALYSIS_WIDTH / origW)
  const w = Math.round(origW * scale)
  const h = Math.round(meta.height * scale)

  const { data: gray } = await getImageOps().grayscaleRaw(imageBuffer, w, h)

  // Find staff systems
  const systems = findStaffSystems(gray, w, h)
  if (systems.length === 0) {
    return { clef: null, keySignature: null, confident: false, staffSystems: [], analysisHeight: h }
  }

  // Match clef templates against up to 3 staff systems for consensus.
  // Each valid system contributes TWO votes: one for the edge-score winner
  // (shape match) and one for the grayscale-score winner (fill-density
  // match). Combining the two signals rescues real clefs whose edge match
  // happens to lose by a few percent on a noisy / tall system — the
  // grayscale signal stays stable across the page even when edge artifacts
  // vary. Voting independently (rather than summing the scores) avoids the
  // failure mode where one template's grayscale runs anomalously high
  // (e.g. the small percussion-bar template spuriously correlates with a
  // staff bracket) and would otherwise dominate a combined score.
  const systemsToCheck = systems.slice(0, 3)
  const votes = new Map<ClefType, number>()
  const systemMatches: ClefMatchResult[][] = []
  let validSystems = 0

  for (const system of systemsToCheck) {
    const matches = await matchClefsInSystem(gray, w, h, system, templates)
    if (matches.length === 0) continue

    const edgeWinner = matches[0]
    // Use edge score for minimum threshold (is this music at all?)
    if (edgeWinner.edgeScore < CLEF_MIN_SCORE) continue
    const grayWinner = [...matches].sort((a, b) => b.grayScore - a.grayScore)[0]

    validSystems++
    votes.set(edgeWinner.name, (votes.get(edgeWinner.name) ?? 0) + 1)
    votes.set(grayWinner.name, (votes.get(grayWinner.name) ?? 0) + 1)
    systemMatches.push(matches)
  }

  // Determine clef detection result
  let clefResult: ClefDetection | null = null
  let clefConfident = false

  let topClef: ClefType | null = null
  let topVotes = 0
  for (const [clef, count] of votes) {
    if (count > topVotes) {
      topVotes = count
      topClef = clef
    }
  }

  if (topClef && validSystems > 0) {
    // Each system contributes 2 votes, so the denominator scales accordingly.
    const consensus = topVotes / (validSystems * 2)

    // Confidence score: best grayscale score the winning clef achieved on
    // any system. Filtering by name (rather than tracking globally) keeps
    // the reported confidence tied to the answer, not to whichever template
    // happened to spike on noise.
    let bestGrayForTop = 0
    for (const matches of systemMatches) {
      for (const m of matches) {
        if (m.name === topClef && m.grayScore > bestGrayForTop) {
          bestGrayForTop = m.grayScore
        }
      }
    }

    clefConfident =
      bestGrayForTop >= CLEF_CONFIDENT_SCORE && consensus >= 0.5
    clefResult = { clef: topClef, confidence: bestGrayForTop }
  }

  // Key signature detection: use first staff system
  const system = systems[0]
  const sysHeight = system.bottom - system.top
  const clefRoiW = Math.round(w * CLEF_ROI_WIDTH_FRACTION)
  const keyRoiX = clefRoiW
  const keyRoiW = Math.round(w * KEY_ROI_WIDTH_FRACTION)
  let keyResult: KeySignatureDetection | null = null

  const accidentals = await countAccidentals(
    gray, w, h,
    keyRoiX, system.top, keyRoiW, sysHeight,
    templates,
  )

  if (accidentals && accidentals.count > 0 && accidentals.count <= 7) {
    const keyMap = accidentals.type === "sharp" ? SHARP_KEYS : FLAT_KEYS
    const key = keyMap[accidentals.count] ?? null
    if (key) {
      keyResult = { key, confidence: accidentals.confidence }
    }
  }

  return {
    clef: clefResult,
    keySignature: keyResult,
    confident: clefConfident,
    staffSystems: systems,
    analysisHeight: h,
  }
}

/**
 * Build token string from template detection results.
 * Format matches Claude Vision output: [treble-clef] [key:Bb]
 */
export function formatDetectionTokens(detection: MusicalSymbolDetection): string {
  const tokens: string[] = []
  if (detection.clef) {
    tokens.push(`[${detection.clef.clef}-clef]`)
  }
  if (detection.keySignature) {
    tokens.push(`[key:${detection.keySignature.key}]`)
  }
  return tokens.join(" ")
}
