/**
 * Local rehearsal-mark detection — no VLM, no network.
 *
 * Pipeline: downscale the page to ~2000px width, find circle/box-framed
 * glyph candidates with pure-pixel analysis (`findEnclosedGlyphCandidates`
 * in @notegruva/image), then classify each candidate by cropping the frame
 * from the full-resolution page, masking away the frame stroke (everything
 * outside the inscribed circle), upscaling, and running the OCR provider on
 * the isolated glyph. PaddleOCR reads these single serif capitals reliably
 * (including "O", which Tesseract's single-char mode refuses), at ~0.5-1s
 * per page all-local.
 *
 * Validated against the Loch Lomond eval (scripts/eval-rehearsal-marks.mts):
 * 10/10 pages perfect — at parity with the banded-VLM path it replaces as
 * the primary, without the per-page API cost and the rate-limit failure mode
 * that silently wiped letters on a third of a production run (June 2026).
 *
 * Two robustness details proven necessary on the eval:
 *  - A mark fused with a neighbour (notehead, slur tip) widens its component;
 *    classification then retries on the square sub-box at each end of the
 *    long axis ("sub-square retry").
 *  - Real marks share the publisher's stamp diameter, so low-confidence
 *    reads are only accepted at the median size of the high-confidence ones
 *    ("size consensus") — this keeps OCR misreads of small text fragments
 *    out of the letter set while letting genuine low-confidence glyphs
 *    (Paddle reads "O" at ~0.5) through.
 */

import {
  eraseLineRuns,
  findEnclosedGlyphCandidates,
  getImageOps,
  isEnclosedRegion,
  type EnclosedGlyphCandidate,
} from "@notegruva/image"
import { getOcrProvider, type OcrProvider } from "@notegruva/ocr"
import type { RehearsalMark } from "./rehearsal-marks.js"

/** Analysis width — frames land at ~50px, comfortably above CC noise. */
const DETECT_WIDTH = 2000

/** Crop mask: keep the inscribed circle of the frame's bounding box,
 *  slightly shrunk so the frame stroke itself is erased. */
const MASK_RADIUS_FRAC = 0.78

/** White border added around the masked glyph before the upscale — single
 *  glyphs flush against the image edge read worse, but an oversized border
 *  makes Paddle's detector hallucinate ghost lines from mask remnants
 *  (observed: "B" + phantom "P"). 10px pre-upscale ≈ 30px in the image the
 *  OCR sees, the geometry the thresholds were tuned on. */
const PAD_PX = 10

/** Upscale factor for the OCR crop. */
const CROP_UPSCALE = 3

/** Reads at or above this confidence anchor the size consensus and are
 *  accepted unconditionally. */
const ANCHOR_CONFIDENCE = 0.9

/** Reads below this confidence are always rejected. */
const MIN_CONFIDENCE = 0.4

/** Without size anchors, mid-confidence reads need at least this much. */
const NO_ANCHOR_MIN_CONFIDENCE = 0.7

/** Accepted size deviation from the anchor median. Tight on purpose: the
 *  publisher stamps one frame size, while the lookalike junk (circled
 *  fingering digits, dynamics fragments) runs ~20-30% smaller. */
const SIZE_TOLERANCE_FRAC = 0.15

/** Reads that carried stray non-glyph characters (frame-stroke remnants the
 *  mask let through, e.g. "C)") need this much confidence — a clean read of
 *  a real letter with a stroke remnant scores ≥0.6, while misreads of
 *  non-mark junk ("\\f") sit near 0.4. */
const DIRTY_READ_MIN_CONFIDENCE = 0.55

/** A second OCR line only counts as ambiguity when it reads as a letter at
 *  or above this confidence — Paddle emits low-confidence non-letter ghosts
 *  ("8", punctuation) off mask remnants next to perfectly valid reads. */
const GHOST_LINE_CONFIDENCE = 0.5

/** Reject a crop when more than this fraction of the band just inside the
 *  mask circle is ink. A real letter floats clear of its frame, so the band
 *  is blank; accidental "enclosures" assembled from ledger lines and stems
 *  have their lines clipped AT the mask boundary, filling the band (ledger
 *  fragments OCR into confident fake letters — three bars read as "E"). */
const BOUNDARY_BAND_MAX_INK = 0.1

/** A fused component is retried on its end sub-squares from this aspect up. */
const RETRY_MIN_ASPECT = 1.08

/** Upper bound on classified candidates per page — a page producing more
 *  enclosure-shaped components than this is noise (photos, dense graphics),
 *  and each classification costs an OCR call. */
const MAX_CANDIDATES = 80

interface ClassifiedMark {
  letter: string
  confidence: number
  xFrac: number
  yFrac: number
  size: number
}

/**
 * Parse an OCR read of an isolated glyph crop. The frame stroke can survive
 * the mask as stray punctuation ("C)"), so tolerate up to two non-glyph
 * characters around exactly one letter; `dirty` reports whether any were
 * present so the caller can demand more confidence. A lone "0" is the
 * letter O — Paddle reads the serif O as a zero — but any other digit
 * combination is rejected (circled numbers are real notation, not marks).
 */
export function parseGlyphText(text: string): { letter: string; dirty: boolean } | null {
  const compact = text.trim().toUpperCase()
  if (compact.length === 0 || compact.length > 3) return null
  const glyphs = compact.replace(/[^A-Z0-9]/g, "")
  const dirty = glyphs.length !== compact.length
  if (glyphs === "0") return { letter: "O", dirty: true }
  if (/^[A-Z]$/.test(glyphs)) return { letter: glyphs, dirty }
  return null
}

async function classifyCandidate(
  pageBuffer: Buffer,
  box: { left: number; top: number; width: number; height: number },
  scale: number,
  pageWidth: number,
  pageHeight: number,
  ocr: OcrProvider,
): Promise<{ letter: string; confidence: number } | null> {
  const ops = getImageOps()
  const left = Math.max(0, Math.round(box.left / scale))
  const top = Math.max(0, Math.round(box.top / scale))
  const width = Math.min(pageWidth - left, Math.round(box.width / scale))
  const height = Math.min(pageHeight - top, Math.round(box.height / scale))
  if (width < 4 || height < 4) return null

  const cropPng = await ops.extract(pageBuffer, { left, top, width, height })
  const raw = await ops.grayscaleRaw(cropPng)

  // Erase the frame: keep only the inscribed circle, slightly shrunk.
  // While at it, measure ink in the band just inside the mask boundary —
  // a real glyph floats clear of its frame, so the band must be blank.
  const cx = raw.width / 2
  const cy = raw.height / 2
  const radius = (Math.min(raw.width, raw.height) / 2) * MASK_RADIUS_FRAC
  const bandInner = (radius - 2) * (radius - 2)
  const radiusSq = radius * radius
  let bandInk = 0
  let bandTotal = 0
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      const dx = x - cx
      const dy = y - cy
      const distSq = dx * dx + dy * dy
      if (distSq > radiusSq) {
        raw.data[y * raw.width + x] = 255
      } else if (distSq >= bandInner) {
        bandTotal++
        if (raw.data[y * raw.width + x] < 160) bandInk++
      }
    }
  }
  if (bandTotal > 0 && bandInk / bandTotal > BOUNDARY_BAND_MAX_INK) return null

  // Pad with white in the pixel domain, then encode + upscale for OCR.
  const pw = raw.width + 2 * PAD_PX
  const ph = raw.height + 2 * PAD_PX
  const padded = new Uint8Array(pw * ph).fill(255)
  for (let y = 0; y < raw.height; y++) {
    padded.set(raw.data.subarray(y * raw.width, (y + 1) * raw.width), (y + PAD_PX) * pw + PAD_PX)
  }
  const paddedPng = await ops.fromGrayRaw({ data: padded, width: pw, height: ph })
  const upscaled = await ops.resize(paddedPng, { width: pw * CROP_UPSCALE })

  // Paddle occasionally emits a ghost second line off mask remnants — take
  // the most confident read, but treat a second confident LETTER as
  // ambiguity rather than picking a winner (a low-confidence digit or
  // punctuation ghost next to a clean read is noise, not ambiguity).
  const lines = (await ocr.detect(upscaled))
    .filter((l) => l.text.trim().length > 0)
    .sort((a, b) => b.mean - a.mean)
  if (lines.length === 0) return null
  if (lines.length > 1 && lines[1].mean >= GHOST_LINE_CONFIDENCE && parseGlyphText(lines[1].text) !== null) {
    return null
  }
  const parsed = parseGlyphText(lines[0].text)
  if (parsed === null) return null
  if (parsed.dirty && lines[0].mean < DIRTY_READ_MIN_CONFIDENCE) return null
  return { letter: parsed.letter, confidence: lines[0].mean }
}

/**
 * Detect rehearsal-mark letters on a page without any VLM call. Returns the
 * accepted marks with real positions and OCR confidences. Throws when the
 * page can't be analysed (unreadable image, OCR engine unavailable) so the
 * caller can distinguish failure from "no marks on this page".
 */
export async function detectRehearsalMarksLocal(
  pageBuffer: Buffer,
  ocrProvider?: OcrProvider,
): Promise<RehearsalMark[]> {
  const ocr = ocrProvider ?? (await getOcrProvider())
  const ops = getImageOps()
  const { width: pageWidth, height: pageHeight } = await ops.metadata(pageBuffer)
  if (pageWidth <= 0 || pageHeight <= 0) {
    throw new Error("rehearsal-local: unreadable page dimensions")
  }

  const scale = Math.min(1, DETECT_WIDTH / pageWidth)
  const w = Math.round(pageWidth * scale)
  const h = Math.round(pageHeight * scale)
  const { data: gray } = await ops.grayscaleRaw(pageBuffer, w, h)

  const candidates = findEnclosedGlyphCandidates(gray, w, h).slice(0, MAX_CANDIDATES)
  // The candidates' raster with lines erased, for validating sub-regions of
  // fused candidates below (same transform findEnclosedGlyphCandidates
  // applies internally).
  const cleaned = eraseLineRuns(gray, w, h)

  const classified: ClassifiedMark[] = []
  for (const cand of candidates) {
    // A mark fused with a neighbour (notehead, slur tip) widens the bbox and
    // shifts the crop mask off the frame, so classify the square sub-box at
    // each end of the long axis too — but only sub-boxes that still contain
    // a complete frame (the enclosure ray-test), otherwise arbitrary halves
    // of circled annotations OCR into confident false letters. Keep the most
    // confident read.
    const boxes: Array<{ left: number; top: number; width: number; height: number }> = [
      cand,
      ...subSquares(cand).filter((sub) => isEnclosedRegion(cleaned, w, sub)),
    ]
    let best: { letter: string; confidence: number; size: number } | null = null
    for (const box of boxes) {
      const read = await classifyCandidate(pageBuffer, box, scale, pageWidth, pageHeight, ocr)
      if (read !== null && (best === null || read.confidence > best.confidence)) {
        best = { ...read, size: Math.max(box.width, box.height) }
      }
    }
    if (best === null) continue
    classified.push({
      letter: best.letter,
      confidence: best.confidence,
      xFrac: (cand.left + cand.width / 2) / w,
      yFrac: (cand.top + cand.height / 2) / h,
      size: best.size,
    })
  }

  const anchors = classified
    .filter((c) => c.confidence >= ANCHOR_CONFIDENCE)
    .map((c) => c.size)
    .sort((a, b) => a - b)
  const medianSize = anchors.length > 0 ? anchors[Math.floor(anchors.length / 2)] : null

  const accepted = classified.filter((c) => {
    if (c.confidence >= ANCHOR_CONFIDENCE) return true
    if (c.confidence < MIN_CONFIDENCE) return false
    if (medianSize === null) return c.confidence >= NO_ANCHOR_MIN_CONFIDENCE
    return Math.abs(c.size - medianSize) <= medianSize * SIZE_TOLERANCE_FRAC
  })

  // Reading order, one mark per letter (keep the most confident read).
  accepted.sort((a, b) => a.yFrac - b.yFrac || a.xFrac - b.xFrac)
  const byLetter = new Map<string, ClassifiedMark>()
  for (const c of accepted) {
    const existing = byLetter.get(c.letter)
    if (!existing || c.confidence > existing.confidence) byLetter.set(c.letter, c)
  }
  return [...byLetter.values()]
    .sort((a, b) => a.yFrac - b.yFrac || a.xFrac - b.xFrac)
    .map((c) => ({ letter: c.letter, xFrac: c.xFrac, yFrac: c.yFrac, confidence: c.confidence }))
}

/** The square sub-boxes at each end of a non-square box's long axis. */
function subSquares(cand: EnclosedGlyphCandidate): Array<{ left: number; top: number; width: number; height: number }> {
  const short = Math.min(cand.width, cand.height)
  const long = Math.max(cand.width, cand.height)
  if (long / short < RETRY_MIN_ASPECT) return []
  if (cand.width > cand.height) {
    return [
      { left: cand.left, top: cand.top, width: short, height: short },
      { left: cand.left + cand.width - short, top: cand.top, width: short, height: short },
    ]
  }
  return [
    { left: cand.left, top: cand.top, width: short, height: short },
    { left: cand.left, top: cand.top + cand.height - short, width: short, height: short },
  ]
}
