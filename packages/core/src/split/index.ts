/**
 * Multi-voice page splitter.
 *
 * Some publishers print two complete instrument parts on a single physical
 * sheet — a Flute page on the top half and an Oboe page on the bottom half,
 * each with its own title, credits, staff systems, and footer. The scanner
 * sees one page; the user wants two voice files. This module detects that
 * layout and slices the buffer into independent per-voice PNG buffers that
 * are then trimmed and fed to extract as separate files.
 *
 * **Input contract**: callers must pass an already-cleaned page (post-orient,
 * post-clean). The projection profile assumes staff lines are horizontal
 * and that scanner margins have been cropped, so a skewed or uncropped
 * buffer degrades detection sharply. The clean pipeline is safe to run on
 * a stacked-voice page because the two voices share one physical sheet:
 * orientation, skew, and outer crop apply to both at once. The inter-voice
 * white valley sits inside the cropped region and is preserved.
 *
 * Detection runs on a downscaled grayscale buffer and uses staff-system
 * clusters from the projection profile. If at least two clusters are
 * separated by a wide low-ink valley, we cut at the midpoint of each
 * valley. Single-voice sheets (one music block + a footer gap) never
 * trigger because we require two clusters to bracket each candidate cut.
 */

import sharp from "sharp"
import { projectionProfile } from "@notegruva/image"
import { detectWithPaddle } from "@notegruva/ocr"
import type { PaddleLine } from "@notegruva/ocr"
import { matchInstruments, parse } from "@notegruva/parser"
import type { InstrumentEntry } from "@notegruva/parser"
import { textSimilarity } from "../text/similarity.js"

export { trimSliceVerticalWhitespace } from "./trim.js"

/**
 * Analysis widths tried in order. The first pass at 800px is fast and
 * works for the typical 1400–2000px scans we see most often. Heavily
 * downsampled high-resolution PDF pages (e.g. 4676 → 800, ~5.8×) lose
 * faint staff lines below the projection-profile ink threshold and
 * misdetect the staff layout, so we fall back to 1600px (~3× downsample
 * for the same source) when the first pass produces no split. Either
 * pass alone leaves real cases broken: keeping 800 alive avoids a
 * regression on the original fixtures (which detect cleanly at 800
 * but lose half their staves at 1600).
 */
const ANALYSIS_WIDTHS = [800, 1600] as const

/**
 * Per-row ink fraction below this counts as "white". Calibrated against
 * footer/copyright bands which still produce some ink but well under
 * music regions (where staff lines push the fraction past 0.05–0.1).
 */
const WHITE_ROW_INK_FRACTION = 0.015

/**
 * Per-row ink fraction at which a row is treated as part of a music
 * region. Matches the threshold used in detectMusicRegions so the two
 * detectors agree on what counts as a staff system.
 */
const INK_ROW_INK_FRACTION = 0.05

/** Tight merge gap (px @ analysis res) between staff lines inside a system. */
const STAFF_MERGE_GAP = 15

/**
 * Minimum staff systems per cluster to count as a real voice region.
 * Two is enough: at the analysis resolution used here (800px wide), a
 * high-resolution PDF page (e.g. 4676px → ~5.8× downsample) can lose
 * faint staff lines during Lanczos filtering, so a half that visually
 * shows four staff systems may only register two reliably-detected ones.
 * The accompanying maxGap and valley checks below carry the heavy lifting
 * of distinguishing a true inter-voice boundary from an unusual within-
 * page jump, so we don't need to demand three staves per side.
 */
const MIN_STAFFS_PER_CLUSTER = 2

/** Minimum vertical extent of a music cluster (px @ analysis res). */
const MIN_CLUSTER_HEIGHT = 40

/**
 * Minimum gap between the last staff of the top cluster and the first
 * staff of the bottom cluster, as a fraction of total page height. Real
 * stacked-voice scans put the entire inter-page band — top-page footer,
 * white margin, bottom-page header (instrument label + title + subtitle
 * + credits + tempo) — into this gap.
 *
 * The original 0.08 calibration assumed a page where the top voice's
 * title got trimmed by the clean stage; with the bleed fix preserving
 * full publisher headers, the cleaned page is taller (e.g. 4707 vs
 * 3561 px on the same source) and the inter-voice gap shrinks to
 * 7% of page height. 0.06 gives a real stacked-voice page a comfortable
 * margin while the relative-gap ratio (max ≥ 1.6× median) still rejects
 * single-voice pages whose gaps clear the floor by virtue of being
 * roughly uniform.
 */
const MIN_INTERPAGE_GAP_FRACTION = 0.06

/**
 * Minimum white-valley height inside the inter-page gap, as a fraction
 * of total page height. The inter-page region contains real text content
 * (top footer, bottom header) that fragments the white margin, so the
 * longest contiguous white run can be as small as 1.5% of page height
 * on tightly-laid-out scans. The MIN_INTERPAGE_GAP_FRACTION check above
 * already guarantees the gap is structurally an inter-voice boundary;
 * this check only ensures we have a reasonable strip of whitespace to
 * place the cut inside.
 */
const MIN_VALLEY_FRACTION = 0.015

/**
 * The largest staff-to-staff gap must be at least this many times the
 * median gap to count as an inter-voice boundary.
 *
 * After page-level clean crops the scanner margins, inter-staff gaps on
 * a normal single-voice page run 8–12% of the cropped page height —
 * comfortably above MIN_INTERPAGE_GAP_FRACTION on its own. The absolute
 * floor was tuned against raw uncropped scans where margins inflated
 * the denominator; on cleaned pages it admits any single-voice page
 * with normal layout as a "split candidate".
 *
 * Real stacked-voice scans put an outlier gap (top footer + white
 * margin + bottom header) at 3–5× the typical inter-staff gap.
 * Single-voice pages have roughly uniform gaps with max/median ≈ 1.0–1.3.
 * 1.6× is comfortably between the two regimes; we still reject false
 * positives on uniform-gap pages while letting genuine inter-voice
 * boundaries (where the outlier dominates the median by a wide margin)
 * through.
 */
const MIN_GAP_RATIO_TO_MEDIAN = 1.6

/**
 * Voice-end "footer" pattern thresholds. A footer band on a publisher
 * sheet is one or two short lines of small text — ISMN, copyright, URL.
 * It detects as a thin (≤2.5% of page height) merged region with at
 * most three text bands.
 *
 * 2.5% (~22px at AW=800 on a 870-row analysis page) catches publisher
 * footers reliably (typical h is 15–22 px) while excluding music staves
 * that detect with a single thick band (h=30–50 — common when
 * downsampling collapses the 5 staff lines into one continuous ink run).
 * The earlier 0.04 admitted those staves as footer candidates and let
 * a pair of consecutive Bariton staves trigger a false footer→header
 * cut on the festtog sax fixture.
 */
const FOOTER_MAX_H_FRACTION = 0.025
const FOOTER_MAX_BANDS = 3

/**
 * Voice-start "header" pattern thresholds. A header block is the
 * instrument label + bold title + subtitle + credits column at the top
 * of a voice. It detects as a tall (≥4.5% of page height) merged region
 * with at least three text bands. 4.5% (~38px at AW=800 on a 870-row
 * analysis page) clears typical publisher headers (h ≈ 50+) while
 * excluding music staves that fall around 30–45 — keeping multi-band
 * percussion or chord-cluster staves from masquerading as headers.
 */
const HEADER_MIN_H_FRACTION = 0.045
const HEADER_MIN_BANDS = 3

/**
 * Minimum number of staff-like regions that must precede a footer
 * candidate for the footer→header detector to fire.
 *
 * On a single-voice page a tempo indicator just below the title block
 * looks like a footer (3 thin text bands, h ≈ 18px at AW=800) and the
 * first music staff just below it looks like a header (5 bands, h ≈ 45px).
 * Projection-profile features alone can't distinguish "tempo above first
 * staff" from "true voice footer" — both regions have similar bandCount,
 * height, and ink-fill ratios because note stems and ledgers push most
 * staff rows above the 5% ink threshold.
 *
 * The structural discriminator: a real voice footer sits AT THE END of a
 * voice's content, after multiple music staves. On a single-voice trombone
 * page the tempo indicator has only the title preceding it (1 staff-like
 * region). On a real stacked-voice page the inter-voice footer has at
 * least the prior voice's staves before it (≥2 regions). Requiring this
 * count rejects the trombone case while preserving stacked-voice splits
 * even when the top voice is a continuation page with only its tail
 * staves visible.
 */
const MIN_STAVES_BEFORE_FOOTER = 2

/**
 * Vertical extent (fraction of page height) of the band OCR'd around a
 * candidate cut to verify it sits on a real voice boundary. Narrow enough
 * to catch only the immediate text on either side of the gap — the
 * bottom voice's instrument label / title at the top of the band, and
 * the top voice's footer (copyright line) at the bottom. Wider bands
 * start swallowing the next voice's full content (instrument lists on
 * a layout page, dynamics from the next staff) and lose discrimination.
 */
const GAP_OCR_BAND_FRACTION = 0.20

/**
 * Slack (in original-page pixels) added below the first staff of the
 * bottom cluster when defining the header zone. A real publisher voice
 * header sits above the bottom cluster's first staff system; an inline
 * annotation like "Sleigh Bells" or "Snare Drum" written above a
 * percussion staff sits at or below that staff (it's a part-change cue
 * inside the same voice's music region). The bottom-cluster boundary
 * naturally separates the two regimes, but staff detection sometimes
 * lands a few rows inside the actual staff body — the slack keeps a
 * matched header that the OCR placed marginally past the detected staff
 * top from being incorrectly rejected.
 */
const HEADER_ZONE_SLACK_PX = 30

/**
 * Substring patterns that flag an OCR line as music-notation noise
 * regardless of whether it's a whole-word match against the dynamics /
 * tempo-term list in extract-stage. OCR commonly returns these terms
 * smashed together with adjacent characters (e.g. "ATempoDall basses"
 * for an "A Tempo" marking above a staff with "Dal basses" written
 * over the bass voice). Substring matching catches those merged reads
 * — required so that a stray "basses" inside a music expression doesn't
 * fire matchInstruments and falsely greenlight a cut.
 */
const MUSIC_NOTATION_NOISE_RE =
  /\b(?:a\s*tempo|atempo|tempo|ritard|rit\.|rallentando|cresc\.?|crescendo|dim\.?|diminuendo|decresc|molto|poco|sempre|staccato|legato|marcato|maestoso|sostenuto|cantabile|espressivo|adagio|andante|allegro|moderato|presto|vivace|accelerando|stringendo|fermata|pizz\.?|arco|dal\s*segno|da\s*capo)/i

/**
 * Lines containing a "cue" suffix describe another instrument's part being
 * cued into this page (e.g. "2nd Bsn. cue" means "the 2nd bassoon plays
 * here, shown as a cue"). The instrument named in the cue is by definition
 * NOT the page's own voice, so a cue line found in the gap-OCR band cannot
 * count as evidence that a new voice starts below the cut. Stripping
 * cue-style annotations before running matchInstruments prevents them
 * from inflating the "label below cut" count and false-accepting a split
 * between a single voice's title block and its own first staff.
 */
const CUE_ANNOTATION_RE = /\bcue\b\.?$/i

export interface VerticalSplitPart {
  /** PNG buffer for this slice. */
  buffer: Buffer
  /** Top of the slice in the original image (pixels). */
  top: number
  /** Height of the slice in the original image (pixels). */
  height: number
}

export interface VerticalSplitResult {
  /** Whether the input was identified as multi-voice. */
  split: boolean
  /** Two or more PNG buffers when split is true; empty when split is false. */
  parts: VerticalSplitPart[]
  /** Y-positions (in original image px) of the cuts that were applied. */
  cuts: number[]
}

interface Cluster {
  top: number
  bottom: number
  staffCount: number
}

/**
 * Detect whether a scanned page contains two or more voices stacked
 * vertically and, when it does, return the per-voice PNG buffers.
 */
export async function detectVerticalSplits(
  input: Buffer,
): Promise<VerticalSplitResult> {
  const meta = await sharp(input).metadata()
  const origW = meta.width ?? 0
  const origH = meta.height ?? 0
  if (origW === 0 || origH === 0) {
    return { split: false, parts: [], cuts: [] }
  }

  let cuts: number[] = []
  let belowClusterTops: number[] = []
  for (const analysisWidth of ANALYSIS_WIDTHS) {
    const scale = Math.min(1, analysisWidth / origW)
    const w = Math.round(origW * scale)
    const h = Math.round(origH * scale)

    const grayBuf = await sharp(input).resize(w, h).grayscale().raw().toBuffer()
    const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

    const clusters = findMusicClusters(gray, w, h)
    if (clusters.length < 2) continue

    const minValleyPx = Math.max(20, Math.floor(h * MIN_VALLEY_FRACTION))
    const cutsAnalysis: number[] = []
    const belowTopsAnalysis: number[] = []
    for (let i = 0; i < clusters.length - 1; i++) {
      const a = clusters[i]
      const b = clusters[i + 1]
      const valley = findWhiteValley(gray, w, a.bottom, b.top)
      if (valley === null) continue
      if (valley.end - valley.start < minValleyPx) continue
      const midAnalysis = Math.floor((valley.start + valley.end) / 2)
      cutsAnalysis.push(midAnalysis)
      belowTopsAnalysis.push(b.top)
    }
    if (cutsAnalysis.length === 0) continue

    cuts = cutsAnalysis.map((c) => Math.round(c / scale))
    belowClusterTops = belowTopsAnalysis.map((t) => Math.round(t / scale))
    break
  }

  if (cuts.length === 0) {
    return { split: false, parts: [], cuts: [] }
  }

  // Verify each candidate cut by OCR'ing a narrow band around it and
  // checking for a real voice boundary (instrument label in the gap).
  // A genuine stacked-voice page has the next voice's header text right
  // below the cut — instrument name, often title, often "arranged by".
  // A single-voice page with an unusually large staff-to-staff gap (the
  // failure mode the geometric heuristics still let through) has only
  // music notation in the gap: dynamics, tempo changes, accent marks,
  // stray note glyphs. The OCR comparison rules out the false positives
  // without disturbing the synthetic two-voice tests that have no text
  // at all (those return the "no-text" verdict, which falls through to
  // the geometry-only path).
  const verifications = await Promise.all(
    cuts.map((cutY, i) =>
      verifyCutHasVoiceHeader(input, cutY, belowClusterTops[i], origW, origH),
    ),
  )
  // Two more checks against the page top, for every cut still standing.
  //
  // Same-voice veto for multi-song pages: a suite part prints each movement
  // with its own header, and the second movement's staff caption ("Finger
  // Cymbals") reads exactly like a new voice's label to the check above. A
  // real stacked-voice sheet has a DIFFERENT instrument above the cut, while
  // a multi-song page repeats the same (instrument, voice).
  //
  // Repeated heading: a second part is a whole part, printed with the
  // piece's heading again, so a line of the page top (the title) stands
  // below the cut too. A cue label ("Bar. Sax.", "1st Horn": what another
  // instrument plays, printed small over a staff) passes the label check
  // but brings no heading. See `repeatsHeading`.
  //
  // A cut with no text around it is kept only on a page with no text at
  // the top either (the synthetic fixtures, which draw bare staff lines).
  const standing = await Promise.all(
    verifications.map(async (v, i) => {
      if (v.verdict === "reject") return false
      const top = await readPageTop(input, cuts[i], origW, origH)
      if (v.verdict === "no-text") return top.length === 0
      if (sharesVoice(top, v.headerEntries)) return false
      return repeatsHeading(top, v.belowTexts)
    }),
  )
  cuts = cuts.filter((_, i) => standing[i])
  if (cuts.length === 0) {
    return { split: false, parts: [], cuts: [] }
  }
  if (await namesEveryInstrument(input, origW)) {
    return { split: false, parts: [], cuts: [] }
  }

  const boundaries = [0, ...cuts, origH]
  const parts: VerticalSplitPart[] = []
  for (let i = 0; i < boundaries.length - 1; i++) {
    const top = boundaries[i]
    const height = boundaries[i + 1] - top
    if (height <= 0) continue
    const buffer = await sharp(input)
      .extract({ left: 0, top, width: origW, height })
      .png()
      .toBuffer()
    parts.push({ buffer, top, height })
  }

  return { split: true, parts, cuts }
}

/** Width the whole page is read at by `namesEveryInstrument`. */
const PAGE_OCR_WIDTH = 1600

/**
 * A page of a full score, or an instrument list, holds no part of its own:
 * it names every instrument of the piece. A score has wide gaps between its
 * staff groups, and the staff labels below such a gap read like the next
 * voice's header to the gap check, so the splitter cut score pages in two
 * (9 in production on 2026-11-17; Rail Riffs' lower halves became "tuba"
 * parts). So the whole page is read once and the parser says what it is,
 * the same way analysis will (`parse`, page type `score` or `overview`).
 * This runs only on a page that still has a cut, a few in a hundred, and
 * a page OCR finds no text on (the synthetic fixtures) is not one.
 */
async function namesEveryInstrument(input: Buffer, origW: number): Promise<boolean> {
  let lines: PaddleLine[] = []
  let height = 0
  try {
    const page = await sharp(input).resize({ width: Math.min(PAGE_OCR_WIDTH, origW) }).png().toBuffer()
    height = (await sharp(page).metadata()).height ?? 0
    lines = await detectWithPaddle(page)
  } catch {
    return false
  }
  const boxed = lines.flatMap((l) => {
    const text = l.text.trim()
    if (!text || !l.box || l.box.length === 0) return []
    const xs = l.box.map((p) => p[0])
    const ys = l.box.map((p) => p[1])
    return [{
      text,
      centerX: (Math.min(...xs) + Math.max(...xs)) / 2,
      centerY: (Math.min(...ys) + Math.max(...ys)) / 2,
      height: Math.max(...ys) - Math.min(...ys),
    }]
  })
  if (boxed.length === 0 || height <= 0) return false
  const text = boxed.map((l) => l.text).join("\n")
  const heights = boxed.map((l) => l.height)
  const yPositions = boxed.map((l) => l.centerY / height)
  const geometry = {
    centerX: boxed.map((l) => l.centerX),
    centerY: boxed.map((l) => l.centerY),
    heights,
  }
  const { pageType, instruments } = parse(text, heights, yPositions, { text, lineHeights: heights, lineYPositions: yPositions, geometry }, undefined, geometry)
  if (pageType === "score") return true
  // An overview by a score word alone ("Dirigent" in a header) can be a part
  // sheet; only one that names three or more instruments is a list.
  return pageType === "overview" && new Set(instruments.map((i) => i.name)).size >= 3
}

/**
 * OCR a narrow band around a candidate cut and decide whether it sits on
 * a real voice boundary. Three verdicts:
 *
 * - `accept` — OCR found an instrument-label match in the gap, the match
 *   sits below the cut, AND it sits within the header zone at the top of
 *   the below-cut region. This is the definitive signal of a new voice
 *   starting below.
 * - `reject` — OCR found text in the gap but either it didn't parse as
 *   an instrument label after the music-notation filter (the gap is
 *   inside a music region), the matched label sits above the cut
 *   (the cut runs between a single voice's title block and its own
 *   first staff — the only instrument label on the page is the page's
 *   own header, not a new voice's), OR every match below the cut sits
 *   deep in the music region rather than at the top of a new voice
 *   (inline part-change annotations like "Sleigh Bells" or "Snare Drum"
 *   on a single percussion page).
 * - `no-text` — OCR returned no readable text at all. Falls through to
 *   the geometric path; covers the synthetic tests that draw raw
 *   staff lines without any glyphs.
 *
 * On `accept`, `headerEntries` carries the parsed instrument entries of the
 * matched labels inside the below-cut header zone, so the caller's
 * same-voice veto can compare them against the page-top labels.
 */
/** A line OCR read in a band, with its height in the band's pixels (every
 *  band is read at the same width, so heights compare across bands). */
interface TextLine {
  text: string
  height: number
}

interface CutVerification {
  verdict: "accept" | "reject" | "no-text"
  headerEntries: InstrumentEntry[]
  /** On `accept`: the other text lines below the cut, not the labels. */
  belowTexts: TextLine[]
}

async function verifyCutHasVoiceHeader(
  input: Buffer,
  cutY: number,
  belowClusterTop: number,
  origW: number,
  origH: number,
): Promise<CutVerification> {
  const noText: CutVerification = { verdict: "no-text", headerEntries: [], belowTexts: [] }
  const reject: CutVerification = { verdict: "reject", headerEntries: [], belowTexts: [] }
  const bandH = Math.floor(origH * GAP_OCR_BAND_FRACTION)
  const bandTop = Math.max(0, Math.min(origH - 1, Math.floor(cutY - bandH / 2)))
  const clampedBandH = Math.min(bandH, origH - bandTop)
  if (clampedBandH < 50) return noText

  let bandBuf: Buffer
  try {
    bandBuf = await sharp(input)
      .extract({ left: 0, top: bandTop, width: origW, height: clampedBandH })
      .resize({ width: Math.min(1600, origW) })
      .png()
      .toBuffer()
  } catch {
    return noText
  }

  let lines: PaddleLine[] = []
  try {
    lines = await detectWithPaddle(bandBuf)
  } catch {
    return noText
  }
  if (lines.length === 0) return noText

  const annotated = lines
    .map((l) => ({ text: l.text.trim(), box: l.box }))
    .filter((l) => l.text.length >= 3)
    .filter((l) => !MUSIC_NOTATION_NOISE_RE.test(l.text))
    .filter((l) => !CUE_ANNOTATION_RE.test(l.text))

  if (annotated.length === 0) return reject

  const { matchedIndices } = matchInstruments(annotated.map((l) => l.text))
  if (matchedIndices.size === 0) return reject

  // Position check: real stacked-voice cuts run between the top voice's
  // footer (copyright / ISMN — no instrument label) and the bottom voice's
  // header (instrument label, title, credits). Every matched instrument
  // label should therefore sit below the cut. The cut is by construction
  // at the vertical centre of the OCR band, and the band buffer was sent
  // to paddle as-is, so box coordinates are band-local with cut at half
  // the band height.
  //
  // A single-voice page whose title block (e.g. "Bb Bass Clarinet")
  // sits just above the first music staff was previously accepted: the
  // largest staff-to-staff gap landed between the title and the first
  // staff, and the OCR band caught the page's own header above the cut.
  // Counting how many matched labels sit on each side filters that case
  // out — the labels are above, so reject.
  const bandMeta = await sharp(bandBuf).metadata()
  const bandPixelH = bandMeta.height ?? clampedBandH
  const bandScale = bandPixelH / clampedBandH
  const cutCenter = bandPixelH / 2
  // Header zone: from the cut down to the first staff of the bottom cluster.
  // Labels that fall inside the bottom cluster's music region are inline
  // annotations (part-change cues like "Sleigh Bells" on a continuation
  // page), not voice headers.
  const headerZoneEndOriginal = belowClusterTop + HEADER_ZONE_SLACK_PX
  const headerZoneEnd = (headerZoneEndOriginal - bandTop) * bandScale
  let aboveCut = 0
  let belowCut = 0
  let inHeaderZone = 0
  const headerEntries: InstrumentEntry[] = []
  for (const idx of matchedIndices) {
    const box = annotated[idx].box
    if (!box || box.length === 0) continue
    const yCenter = box.reduce((sum, p) => sum + p[1], 0) / box.length
    if (yCenter < cutCenter) {
      aboveCut++
    } else {
      belowCut++
      if (yCenter <= headerZoneEnd) {
        inHeaderZone++
        headerEntries.push(...matchInstruments([annotated[idx].text]).entries)
      }
    }
  }
  if (aboveCut > belowCut) return reject
  if (inHeaderZone === 0) return reject
  const belowTexts = annotated.flatMap((line, idx) => {
    if (matchedIndices.has(idx) || !line.box || line.box.length === 0) return []
    const yCenter = line.box.reduce((sum, p) => sum + p[1], 0) / line.box.length
    return yCenter >= cutCenter ? [{ text: line.text, height: boxHeight(line.box) }] : []
  })
  return { verdict: "accept", headerEntries, belowTexts }
}

/**
 * The text lines of the page-top header zone, without music notation and
 * cue annotations. Empty when OCR reads nothing or fails.
 *
 * The band is the top GAP_OCR_BAND_FRACTION of the page (clamped to the
 * cut), the same height the gap check OCRs. Anchoring to the detected
 * staff top instead is unreliable: the projection profile often classifies
 * the title block itself as the first "staff", which would truncate the
 * band above the part label.
 */
async function readPageTop(input: Buffer, cutY: number, origW: number, origH: number): Promise<TextLine[]> {
  const bandEnd = Math.min(cutY, Math.floor(origH * GAP_OCR_BAND_FRACTION))
  if (bandEnd < 50) return []
  try {
    const bandBuf = await sharp(input)
      .extract({ left: 0, top: 0, width: origW, height: bandEnd })
      .resize({ width: Math.min(1600, origW) })
      .png()
      .toBuffer()
    const lines = await detectWithPaddle(bandBuf)
    return lines
      .map((l) => ({ text: l.text.trim(), height: boxHeight(l.box) }))
      .filter((l) => l.text.length >= 3)
      .filter((l) => !MUSIC_NOTATION_NOISE_RE.test(l.text))
      .filter((l) => !CUE_ANNOTATION_RE.test(l.text))
  } catch {
    return []
  }
}

/**
 * Whether any of the below-cut header labels names the same (instrument,
 * voice) as a label at the page top. When it does, the "new voice" below
 * the cut is the same part continuing into its next movement (the
 * multi-song suite layout) and the cut must not be applied. Compared on
 * (name, voice) pairs so a genuine 1st-flute-over-2nd-flute stacked sheet
 * (same name, different voice) still splits.
 */
function sharesVoice(top: TextLine[], headerEntries: InstrumentEntry[]): boolean {
  if (top.length === 0 || headerEntries.length === 0) return false
  return matchInstruments(top.map((l) => l.text)).entries.some((t) =>
    headerEntries.some((h) => h.name === t.name && h.voice === t.voice),
  )
}

function boxHeight(box: PaddleLine["box"]): number {
  if (!box || box.length === 0) return 0
  const ys = box.map((p) => p[1])
  return Math.max(...ys) - Math.min(...ys)
}

/** A heading line has at least this many letters and digits... */
const HEADING_MIN_LENGTH = 8
/** ...and is the same line when this much of it reads the same... */
const HEADING_SIMILARITY = 0.8
/** ...at about the same size: the smaller is at least this much of the
 *  larger. A medley names a tune after the piece ("The Polar Express" over
 *  its second tune), in small print under a large title. */
const HEADING_SIZE_RATIO = 0.7
/** A credit line. A songbook prints the arranger over every song, so a
 *  repeated credit does not tell a second part from the next song. */
const CREDIT_LINE_RE = /^(?:arr|comp|music|musikk|tekst|text|words|lyrics)\b|\bby\b/i

/**
 * Whether a heading line of the page top is printed again below the cut.
 *
 * A sheet with two parts on it holds two whole parts of one piece: each
 * has the title over it (the Festtog fixtures: "Oboe" below the cut stands
 * beside the same title and subtitle as "Flute" at the top). A cue label
 * stands alone over a staff. On 2026-12-03 every one of the 18 cuts the
 * splitter still made on production pages was at such a label ("Bar. Sax.",
 * "1st Horn", "Ten. sax:", "Tuba"), or at the next tune of a medley, whose
 * title is another one or is printed smaller. None was a sheet with two
 * parts.
 *
 * Not caught: a sheet with the second pages of two parts, which print no
 * title. It stays one page.
 */
function repeatsHeading(top: TextLine[], below: TextLine[]): boolean {
  const headings = (lines: TextLine[]) =>
    lines
      .filter((l) => !CREDIT_LINE_RE.test(l.text))
      .map((l) => ({ key: l.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""), height: l.height }))
      .filter((l) => l.key.length >= HEADING_MIN_LENGTH)
  const sameSize = (a: number, b: number) => Math.min(a, b) >= Math.max(a, b) * HEADING_SIZE_RATIO
  const lower = headings(below)
  return headings(top).some((t) =>
    lower.some(
      (b) => sameSize(t.height, b.height) && (b.key === t.key || textSimilarity(t.key, b.key) >= HEADING_SIMILARITY),
    ),
  )
}

/**
 * Group detected staff systems into per-voice clusters by cutting at the
 * single largest vertical gap between consecutive staves.
 *
 * A previous fixed-threshold "merge nearby staves" approach was brittle:
 * intra-page gaps on a single voice (e.g. between a Bariton header band
 * and its first staff) can run up to ~2× a typical inter-staff gap, so
 * any constant chosen big enough to merge them would also merge a real
 * inter-page valley. Using the position of the maximum gap as the cut
 * sidesteps the merge-threshold tuning entirely; the gap is whatever the
 * staff layout naturally produces, and the inter-page valley is — by
 * construction — the widest spacing in the page.
 *
 * Each side of the cut must carry at least MIN_STAFFS_PER_CLUSTER staff
 * systems and span at least MIN_CLUSTER_HEIGHT pixels — otherwise the
 * "largest gap" is just an unusual within-page jump (e.g. a sole footer
 * text band detected as a sparse staff after a wide white margin) rather
 * than a true voice boundary. The valley-width check applied by the
 * caller still has to clear MIN_VALLEY_FRACTION before any cut is made.
 */
function findMusicClusters(
  gray: Uint8Array,
  w: number,
  h: number,
): Cluster[] {
  const profile = projectionProfile(gray, w, h, 0)
  const inkThreshold = w * INK_ROW_INK_FRACTION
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
  if (inBand) bands.push({ top: bandStart, bottom: h })

  const merged: Array<{ top: number; bottom: number }> = []
  for (const band of bands) {
    const prev = merged[merged.length - 1]
    if (prev && band.top - prev.bottom < STAFF_MERGE_GAP) {
      prev.bottom = band.bottom
    } else {
      merged.push({ ...band })
    }
  }

  // Two ways for a merged region to qualify as a music staff system,
  // each tuned to a different analysis-resolution / scan-quality regime:
  //   (a) bandCount ≥ 3 with h ≥ 10 — the standard signature of a 5-line
  //       staff where at least three lines were detected as separate ink
  //       bands. h ≥ 10 admits partial detections at heavy downsample
  //       ratios; the bandCount filter still excludes most non-staff text
  //       bands (instrument labels, titles, single tempo lines) which
  //       typically register with bandCount of 1 or 2.
  //   (b) bandCount ≥ 2 with h ≥ 30 — the signature at higher analysis
  //       resolutions when faint staff lines blur together: the system
  //       still registers as a tall (≥30px) ink region, but only one or
  //       two distinct bands separate via white gaps. h ≥ 30 keeps text
  //       headers (typically <25px tall at the same resolution) from
  //       slipping through. Going further — admitting bandCount ≥ 1 —
  //       buys a few more bass-clef and percussion staves but fragments
  //       the inter-page gap on the same pages by detecting an extra
  //       phantom staff inside it, so the net effect is negative.
  interface Staff {
    top: number
    bottom: number
    bandCount: number
  }

  const staves: Staff[] = []
  for (const r of merged) {
    const height = r.bottom - r.top
    if (height < 10) continue
    let count = 0
    for (const b of bands) {
      if (b.top >= r.top && b.bottom <= r.bottom) count++
    }
    if (count >= 3 || (count >= 2 && height >= 30)) {
      staves.push({ top: r.top, bottom: r.bottom, bandCount: count })
    }
  }

  if (staves.length < 2 * MIN_STAFFS_PER_CLUSTER) return []

  // First pass — voice-transition detection. A real publisher boundary
  // looks like [thin footer text band] → [tall multi-line header block].
  // This is the only pattern we care about and it's specific enough that
  // we can take it over the largest-gap heuristic when present.
  //
  // Why we need this: when the bottom voice has staves the projection
  // profile underdetects (single-line percussion staves with bandCount=1
  // don't qualify as "staves"), the apparent gap layout collapses — the
  // bottom voice's header sits right next to its own footer with the
  // unrecognized percussion staves filling the gap. The largest-gap
  // heuristic then either picks a wrong-place cut inside the bottom
  // voice or rejects via the relative-gap ratio. Footer→header detection
  // ignores gap geometry inside the bottom voice and locks onto the
  // unambiguous publisher signature instead.
  const footerMaxH = FOOTER_MAX_H_FRACTION * h
  const headerMinH = HEADER_MIN_H_FRACTION * h
  const interpageGapFloor = MIN_INTERPAGE_GAP_FRACTION * h
  let cutIdx = -1
  for (let i = 1; i < staves.length; i++) {
    const prev = staves[i - 1]
    const curr = staves[i]
    const prevH = prev.bottom - prev.top
    const currH = curr.bottom - curr.top
    const isFooterLike = prevH <= footerMaxH && prev.bandCount <= FOOTER_MAX_BANDS
    const isHeaderLike = currH >= headerMinH && curr.bandCount >= HEADER_MIN_BANDS
    if (!isFooterLike || !isHeaderLike) continue
    // i-1 is the index of prev (the footer candidate). The footer must
    // be preceded by enough music content that it can't be confused
    // with a tempo indicator above the first staff of a single-voice
    // page — see MIN_STAVES_BEFORE_FOOTER for the calibration story.
    if (i - 1 < MIN_STAVES_BEFORE_FOOTER) continue
    const gap = curr.top - prev.bottom
    if (gap < interpageGapFloor) continue
    cutIdx = i - 1
    break
  }

  // Fallback — largest valid staff-to-staff gap. Pick the largest gap
  // that leaves at least MIN_STAFFS_PER_CLUSTER staves on each side and
  // require both an absolute floor (interpage gap) and a relative
  // outlier (max ≥ ratio × median) to fire. This catches stacked-voice
  // pages where the footer/header signature didn't trigger — synthetic
  // tests, scans where one voice's header didn't qualify under the
  // multi-band test, etc.
  if (cutIdx < 0) {
    let maxGap = 0
    for (let i = 1; i < staves.length; i++) {
      const above = i
      const below = staves.length - i
      if (above < MIN_STAFFS_PER_CLUSTER) continue
      if (below < MIN_STAFFS_PER_CLUSTER) continue
      const gap = staves[i].top - staves[i - 1].bottom
      if (gap > maxGap) {
        maxGap = gap
        cutIdx = i - 1
      }
    }
    if (cutIdx < 0) return []
    if (maxGap < interpageGapFloor) return []

    const allGaps: number[] = []
    for (let i = 1; i < staves.length; i++) {
      allGaps.push(staves[i].top - staves[i - 1].bottom)
    }
    const sortedGaps = [...allGaps].sort((a, b) => a - b)
    const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)]
    if (medianGap > 0 && maxGap < MIN_GAP_RATIO_TO_MEDIAN * medianGap) return []
  }

  const aboveCount = cutIdx + 1
  const belowCount = staves.length - aboveCount

  const above: Cluster = {
    top: staves[0].top,
    bottom: staves[cutIdx].bottom,
    staffCount: aboveCount,
  }
  const below: Cluster = {
    top: staves[cutIdx + 1].top,
    bottom: staves[staves.length - 1].bottom,
    staffCount: belowCount,
  }
  if (above.bottom - above.top < MIN_CLUSTER_HEIGHT) return []
  if (below.bottom - below.top < MIN_CLUSTER_HEIGHT) return []
  return [above, below]
}

/**
 * Find the longest run of near-white rows between `from` (exclusive) and
 * `to` (exclusive). Rows with ink density above WHITE_ROW_INK_FRACTION
 * count as content (this admits the publisher footer line — copyright,
 * URL, ISMN — without classifying it as a music region, but rejects rows
 * that contain meaningful staff or text bands).
 */
function findWhiteValley(
  gray: Uint8Array,
  w: number,
  from: number,
  to: number,
): { start: number; end: number } | null {
  if (to <= from) return null
  const inkLimit = w * WHITE_ROW_INK_FRACTION
  let bestStart = -1
  let bestEnd = -1
  let runStart = -1
  for (let y = from; y < to; y++) {
    let inkCount = 0
    const offset = y * w
    for (let x = 0; x < w; x++) {
      if (gray[offset + x] < 200) inkCount++
    }
    if (inkCount <= inkLimit) {
      if (runStart === -1) runStart = y
    } else if (runStart !== -1) {
      if (y - runStart > bestEnd - bestStart) {
        bestStart = runStart
        bestEnd = y
      }
      runStart = -1
    }
  }
  if (runStart !== -1 && to - runStart > bestEnd - bestStart) {
    bestStart = runStart
    bestEnd = to
  }
  if (bestStart === -1) return null
  return { start: bestStart, end: bestEnd }
}
