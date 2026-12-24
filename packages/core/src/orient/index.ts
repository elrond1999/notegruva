/**
 * Full orientation pipeline: coarse rotation + OCR refinement + skew.
 *
 * This is the FIRST stage in the processing pipeline. It receives a raw
 * scan and outputs a properly oriented image:
 *
 * 1. Coarse orientation (0/90/180/270) via Sobel energy + text gravity
 * 2. OCR-based 0/180 refinement — compares PaddleOCR readability
 * 3. Structural signal — ink density + text gravity on downscaled image
 * 4. Skew correction: projection sweep, OCR text line angles as the fallback
 *
 * Applies all corrections in a single sharp rotation.
 */

import { readFile } from "node:fs/promises"
import sharp from "sharp"
import type { Orientation, ImageType } from "../clean/types.js"
import type { OrientResult, OrientAnalysis, OrientSignal } from "./types.js"
import { detectWithPaddle } from "@notegruva/ocr"
import type { PaddleLine } from "@notegruva/ocr"
import { detectWithTesseract } from "@notegruva/ocr"
import { timed, type TimingContext } from "@notegruva/telemetry"
import { hasTesseract } from "../util/which.js"
import { detectOrientationHough, HOUGH_ANALYSIS_WIDTH } from "./hough-lines.js"
import { detectSkewFromOcrLines } from "./ocr-skew.js"
import { skewCorrection } from "./skew-correction.js"
import { detectSkew as detectSkewByVariance } from "../clean/detect-skew.js"
import { computeCropWithProfiles } from "../clean/crop.js"
import { detectOrientationWithProfiles } from "../clean/detect-orient.js"
import { rotateGray } from "@notegruva/image"
import { detectImageType } from "../clean/detect-type.js"
import { countStaffSystems } from "./staff-count.js"

export type { OrientResult, OrientAnalysis, OrientSignal } from "./types.js"
export { countStaffSystems } from "./staff-count.js"
export { detectFinalBarline } from "./final-barline.js"
export type { FinalBarlineResult } from "./final-barline.js"
export { detectRehearsalMarks } from "./rehearsal-marks.js"
export type { RehearsalMark, RehearsalMarkResult } from "./rehearsal-marks.js"

/** Minimum confidence for a signal to participate in voting on its own. */
const MIN_CONFIDENCE = 0.15

/**
 * Combined-confidence floor for the paddle + tesseract OCR-pair vote.
 * Two independent OCR engines agreeing on the same orientation is strong
 * evidence even when each one is hovering well below MIN_CONFIDENCE —
 * text either reads better on the rotated image or it doesn't, and both
 * engines independently picked the same side. The earlier "each engine
 * ≥ 0.10" cutoff missed real flips where tesseract scored 0.05-0.09 on
 * the sparse text of a continuation page (observed: 184245.pdf sides
 * 1, 6, 22 of Loch Lomond, paddle 0.07-0.15 / tess 0.07-0.11 both said
 * 180, structural 1.0 said 0, structural won). The combined floor (sum
 * ≥ 0.10) treats the engines as a pair: their joint readability signal
 * has to clear the same total bar that a single confident OCR signal
 * would clear, but the bar can be paid in either engine's "currency".
 */
const MIN_CONFIDENCE_OCR_PAIR_SUM = 0.1

/** Downscale width for OCR — higher resolution gives more precise bounding boxes. */
const OCR_WIDTH = 1600

/**
 * Hard cap for the secondary Tesseract orientation pass. PaddleOCR is the
 * primary orient engine; Tesseract is only a tiebreaker, and `--psm 11` can
 * spin for ~2 min of CPU on a dense graphical page — bound it so a runaway
 * page is killed and falls back to the paddle/structural verdict.
 *
 * The cap must be GENEROUS, not snug. A timed-out call returns no lines, which
 * silences the Tesseract signal — and the only pages that reach Tesseract at
 * all (legible but paddle-uncertain, see the gate below) are exactly the pages
 * whose flip hinges on its vote. The earlier 8 s cap, sized to Tesseract's
 * idle-machine cost, fired on every call during a real ingest burst (cold
 * worker boot + paddle model download contending for the cores) and shipped a
 * whole band of sparse continuation pages upside down (Loch Lomond, note set
 * XYcfQek_W6dHc3GLr3F0J — see orient.pixel.test.ts). Post-gate, Tesseract runs on a
 * handful of pages per set, so a 30 s ceiling costs little in the worst case
 * while still bounding the minutes-long pathology. Env-overridable for tuning.
 * 0 disables the cap.
 */
const ORIENT_TESSERACT_TIMEOUT_MS = Number(process.env.ORIENT_TESSERACT_TIMEOUT_MS) || 30_000

/**
 * Absolute-readability ramp for the OCR orientation signal, in scoreLines
 * units (sum of mean-confidence × text-length across recognized lines).
 *
 * buildOcrSignal's confidence is a RELATIVE difference (|s0−s180| / total),
 * which stays high even when both readings are noise: a dense small-text
 * page that PaddleOCR can't read scores ~3 vs ~5 in the two orientations and
 * yields a "decisive" 0.35 from pure garbage. Legible pages score in the
 * hundreds (a title cover ≈ 200, a conductor sheet ≈ 500), so the OCR verdict
 * only deserves weight once the page yields real text. Confidence is scaled
 * by a linear ramp from READABILITY_LO (no weight — the reading is noise) to
 * READABILITY_HI (full weight). Below LO the OCR signal is silenced so it
 * can't drive an orientation flip on a page OCR effectively can't read.
 */
const OCR_READABILITY_LO = 10
const OCR_READABILITY_HI = 50

/**
 * Thresholds for the 4-way OCR orientation fallback (see the resolver near the
 * end of `orient`), in wordScore units: confidence × letters, counting only
 * runs of four letters or more. When the page shows no real words in the
 * coarse 0/180 orientation, the two sideways rotations are OCR'd too; the page
 * is re-oriented to a sideways winner only when it reads as real words
 * (≥ OCR_SIDEWAYS_MIN_WORDS, about five words) and is far ahead of every other
 * rotation (≥ OCR_SIDEWAYS_DOMINANCE×), so a near-tie never triggers a
 * quarter-turn.
 *
 * Words, not characters. Music read the wrong way round gives OCR plenty of
 * loose characters ("1 a a", "o » a  a o S 3 N"), and the earlier measure
 * (scoreLines: every character counts) saw text in them: a sideways clarinet
 * part scored 62 as scanned, over the "no text here" limit of 40, so the
 * sideways rotations were never tried and the page stayed sideways (note set
 * Zcd_TgHB7RNAzmabQM9ca). The same pages by words: 0 as scanned, 349 and 406
 * upright, 3 and 5 the other way up. Measured on 13 real pages, the upright
 * rotation scored 22 to 1370 with two exceptions (4 and 5, continuation pages
 * with almost no text) and every wrong rotation 0 to 15.
 */
const OCR_SIDEWAYS_MIN_WORDS = 20
const OCR_SIDEWAYS_DOMINANCE = 3

/** Target width for coarse analysis (balance speed vs accuracy). */
const ANALYSIS_WIDTH = 800

/**
 * Standard deviation below this means blank page.
 * A blank page (uniform white) has stdev ≈ 0-2.
 * A content page (ink on white) has stdev > 20.
 */
const BLANK_STDEV_THRESHOLD = 5

/**
 * Run full orientation pipeline on a raw scan.
 *
 * @param input - File path or raw image buffer
 * @param context - Optional attribution for the sub-stage timings this emits
 *   (`orient.staff-count`, `orient.paddle`, `orient.tesseract`,
 *   `orient.sideways-ocr`). The caller still wraps the whole call in a single
 *   `orient` timing; these break down where that time goes. No-op when no
 *   metrics sink is installed.
 * @returns Oriented buffer and analysis details
 */
export async function orient(
  input: string | Buffer,
  context: { noteSetId?: string; fileId?: string; pageNumber?: number } = {},
): Promise<OrientResult> {
  const tctx = (stage: string): TimingContext => ({
    stage,
    noteSetId: context.noteSetId,
    fileId: context.fileId,
    pageNumber: context.pageNumber,
  })

  const metadata = await sharp(input).metadata()
  const originalWidth = metadata.width ?? 0
  const originalHeight = metadata.height ?? 0

  const getOriginalBuffer = () =>
    typeof input === "string" ? readFile(input) : Promise.resolve(input)

  if (originalWidth === 0 || originalHeight === 0) {
    return {
      outputBuffer: await getOriginalBuffer(),
      analysis: emptyAnalysis(),
      ocrLines: [],
      ocrImageWidth: 0,
    }
  }

  // Downscale for coarse analysis
  const scale = Math.min(1, ANALYSIS_WIDTH / originalWidth)
  const analysisWidth = Math.round(originalWidth * scale)
  const analysisHeight = Math.round(originalHeight * scale)

  const downscaledBuf = await sharp(input)
    .resize(analysisWidth, analysisHeight, { fit: "fill" })
    .grayscale()
    .png()
    .toBuffer()

  // Check for blank page
  const stats = await sharp(downscaledBuf).stats()
  const stdev = stats.channels[0].stdev
  if (stdev < BLANK_STDEV_THRESHOLD) {
    return {
      outputBuffer: await getOriginalBuffer(),
      analysis: { ...emptyAnalysis(), isBlank: true },
      ocrLines: [],
      ocrImageWidth: 0,
    }
  }

  // Detect image type (sheet vs cover) from RGB
  const { data: rgbData, info: rgbInfo } = await sharp(input)
    .resize(analysisWidth, analysisHeight, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const rgb = new Uint8Array(rgbData.buffer, rgbData.byteOffset, rgbData.length)
  let imageType = detectImageType(rgb, rgbInfo.width, rgbInfo.height)

  // Extract grayscale for structural analysis
  const { data: rawData } = await sharp(downscaledBuf)
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true })
  const gray = new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.length)

  // Structural cover check: pages with no detectable staff systems in any
  // orientation are not sheet music regardless of color content. The
  // color-based detector misses monochrome covers (a black design + text
  // on white paper has near-zero saturation), and without this override
  // analyze's parser matches cover text against instrument aliases —
  // "TRUMPET" inside "Bb TRUMPET SOLO WITH CONCERT BAND" promotes the
  // cover to a trumpet part. Counting staff systems on both the original
  // and the 90°-rotated buffer separates real (possibly sideways) sheet
  // music from a cover, since a sideways music page exposes its staves
  // only after rotation.
  //
  // The count runs on the sheet alone, not on the whole scan. A small sheet on
  // a large glass (an A4 part lying on an A3 scanner) fills half the image, and
  // the counter measures in shares of the image: at its analysis widths the
  // five lines of a staff fuse and no row comes near a staff line's share of
  // the width. Such pages counted 2 staves of 9, were called covers and were
  // left sideways (note set Zcd_TgHB7RNAzmabQM9ca, 6 of 117 pages; the others
  // passed by luck). The page is also not deskewed yet, so the count tolerates
  // a small tilt.
  const { crop: preCrop, profiles } = computeCropWithProfiles(gray, analysisWidth, analysisHeight)
  const rawBuf = typeof input === "string" ? await readFile(input) : input
  const sheetBuf = await cutToContent(rawBuf, originalWidth, originalHeight, preCrop, scale)
  const rotated90Buf = await sharp(sheetBuf)
    .rotate(90, { background: "#ffffff" })
    .png()
    .toBuffer()
  const [origStaffs, rotated90Staffs] = await timed(tctx("orient.staff-count"), () =>
    Promise.all([
      countStaffSystems(sheetBuf, { tiltTolerant: true }),
      countStaffSystems(rotated90Buf, { tiltTolerant: true }),
    ]),
  )
  const maxStaffs = Math.max(origStaffs, rotated90Staffs)
  if (imageType !== "cover" && maxStaffs < 3) {
    imageType = "cover"
  }

  // ── Coarse orientation (0/90/180/270) ──────────────────────────────
  let coarseOrientation: Orientation = 0
  if (imageType !== "cover") {
    coarseOrientation = detectOrientationWithProfiles(
      gray, analysisWidth, analysisHeight, profiles, preCrop,
    )
  }

  // Sanity-check 90°/270° rotations against staff-system counts. The
  // Sobel + content-aspect heuristic in detectOrientationWithProfiles is
  // designed for sheet music: long horizontal staff lines vs no horizontal
  // staff lines. 270° rotation produces the same staff orientation as 90°
  // (both expose horizontal staves), so the same rotated90Staffs count
  // applies to either direction. Only keep the rotation when the rotated
  // form actually exposes more staff systems than the original.
  if (coarseOrientation === 90 || coarseOrientation === 270) {
    const isMusicRotation =
      rotated90Staffs >= 3 && rotated90Staffs >= 2 * Math.max(1, origStaffs)
    if (!isMusicRotation) coarseOrientation = 0
  }

  // Sanity-check a 180° coarse flip against horizontal staff evidence. The
  // 0↔180 disambiguation in detectOrientationWithProfiles is a sheet-music
  // heuristic: it assumes the page's title / first staff system sits at the
  // top (denser top, glyph gravity above the staff line). A page with no
  // detectable horizontal staff systems in its current orientation doesn't
  // satisfy that premise — e.g. a landscape instrumentation / overview text
  // page whose dense table at the bottom reads as "denser bottom → upside
  // down" — so a structural-only 180 is unsupported and we keep it as
  // scanned. A genuinely upside-down sheet still has horizontal staves
  // (origStaffs ≥ 3), and a legible upside-down text/cover page is still
  // flipped by the OCR refinement below; this only drops the structural flip
  // on staff-less pages OCR also can't read.
  if (coarseOrientation === 180 && origStaffs < 3) {
    coarseOrientation = 0
  }

  // Apply coarse rotation to analysis buffer for OCR comparison
  let orientedGray = gray
  let ow = analysisWidth
  let oh = analysisHeight
  if (coarseOrientation !== 0) {
    const rotated = rotateGray(gray, analysisWidth, analysisHeight, coarseOrientation)
    orientedGray = rotated.gray
    ow = rotated.width
    oh = rotated.height
  }

  // ── OCR-based 0/180 refinement ─────────────────────────────────────
  // After coarse rotation, run OCR at 0° and 180° on the coarse-rotated
  // image to refine 0-vs-180 disambiguation.

  // Prepare full-res coarse-rotated buffer for OCR
  let coarseRotatedBuf: Buffer
  if (coarseOrientation !== 0) {
    coarseRotatedBuf = await sharp(input)
      .rotate(coarseOrientation, { background: "#ffffff" })
      .png()
      .toBuffer()
  } else {
    coarseRotatedBuf = typeof input === "string"
      ? await readFile(input)
      : input
  }

  const coarseMeta = await sharp(coarseRotatedBuf).metadata()
  const coarseW = coarseMeta.width ?? originalWidth
  const coarseH = coarseMeta.height ?? originalHeight

  // Downscale for OCR
  const ocrScale = Math.min(1, OCR_WIDTH / coarseW)
  const smallBuffer = ocrScale < 1
    ? await sharp(coarseRotatedBuf)
        .resize(Math.round(coarseW * ocrScale), undefined, { fit: "inside" })
        .png()
        .toBuffer()
    : await sharp(coarseRotatedBuf).png().toBuffer()

  const rotated180Buffer = await sharp(smallBuffer).rotate(180).png().toBuffer()

  // Structural analysis on coarse-rotated buffer
  const structScale = Math.min(1, HOUGH_ANALYSIS_WIDTH / coarseW)
  const structW = Math.round(coarseW * structScale)
  const structH = Math.round(coarseH * structScale)

  const { data: structGrayData } = await sharp(coarseRotatedBuf)
    .resize(structW, structH, { fit: "fill" })
    .grayscale()
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true })

  const structGray = new Uint8Array(
    structGrayData.buffer,
    structGrayData.byteOffset,
    structGrayData.length,
  )

  // Run the paddle pair + structural analysis in parallel. detectWithPaddle
  // accepts Buffer directly — no temp files needed. Each paddle call is timed
  // separately (one row per orientation) so the breakdown shows paddle cost.
  const [lines0, lines180, structuralSignal] = await Promise.all([
    timed(tctx("orient.paddle"), () => detectWithPaddle(smallBuffer).catch((): PaddleLine[] => [])),
    timed(tctx("orient.paddle"), () =>
      detectWithPaddle(rotated180Buffer).catch((): PaddleLine[] => []),
    ),
    Promise.resolve(detectOrientationHough(structGray, structW, structH)),
  ])

  // Build the paddle signal up front so we can decide whether Tesseract is even
  // worth running before paying for it.
  const reliable = hasReadableText(lines0) || hasReadableText(lines180)
  const ocrSignal = buildOcrSignal(reliable ? lines0 : [], reliable ? lines180 : [], "paddle-ocr")
  const coarseSignal: OrientSignal = {
    orientation: coarseOrientation,
    confidence: coarseOrientation !== 0 ? 0.4 : 0,
    method: "coarse",
  }
  const signals: OrientSignal[] = [ocrSignal, structuralSignal, coarseSignal]

  // Primary-engine legibility gate. PaddleOCR is the primary text engine; its
  // scoreLines total measures how much real text the page yields. When that is
  // below READABILITY_LO the page is OCR-illegible (dense tiny text, photo-only
  // cover) — and Tesseract, which scores noise as text more readily, can post a
  // confident-looking verdict on the same garbage (observed: this overview page
  // reads as ~8 in scoreLines yet Tesseract votes 180 at 0.38 at some scales).
  const paddleReadability = scoreLines(lines0) + scoreLines(lines180)
  const ocrLegible = reliable && paddleReadability >= OCR_READABILITY_LO

  // ── Tesseract: secondary signal, run ONLY when it can change the verdict ──
  // Tesseract (`--psm 11`) is pathologically slow on dense music and almost
  // always burns its full kill-timeout (~8 s/orientation), yet it only ever
  // affects the 0/180 vote on a narrow band of pages:
  //   • when paddle clears MIN_CONFIDENCE the credible path in `vote()` returns
  //     paddle's verdict regardless of what tesseract says, and
  //   • when the page is OCR-illegible (`!ocrLegible`) the tesseract signal was
  //     silenced to confidence 0 anyway.
  // So tesseract only matters on a legible-but-paddle-uncertain page — the
  // sparse continuation pages it was originally added to rescue (Loch Lomond
  // sides 1/6/22, n7myKHBfU3Q79MyOKDG7O 184530 side 5). Gating on exactly that
  // band is behaviour-preserving for the vote — in every skipped case the
  // outcome is identical with or without the tesseract signal — while skipping
  // ~16 s of doomed OCR on the common dense, legible page where paddle is
  // already confident.
  const useTesseract =
    ocrLegible && ocrSignal.confidence < MIN_CONFIDENCE && (await hasTesseract())
  // The .catch sits OUTSIDE timed() so a timeout/failure is recorded as
  // success=false with the error in detail — a killed Tesseract silences the
  // rescue vote, and that must be visible in stage_timings, not disguised as
  // a fast successful call.
  if (useTesseract) {
    const [tessLines0, tessLines180] = await Promise.all([
      timed(tctx("orient.tesseract"), () =>
        detectWithTesseract(smallBuffer, { timeoutMs: ORIENT_TESSERACT_TIMEOUT_MS }),
      ).catch((): PaddleLine[] => []),
      timed(tctx("orient.tesseract"), () =>
        detectWithTesseract(rotated180Buffer, { timeoutMs: ORIENT_TESSERACT_TIMEOUT_MS }),
      ).catch((): PaddleLine[] => []),
    ])
    const tess = buildOcrSignal(tessLines0, tessLines180, "tesseract")
    // Sparse continuation pages can land just below the two-vote floor.
    // Verify a weak flip at a second scale before overriding upright Paddle.
    const combined = tess.confidence + structuralSignal.confidence
    const retryWidth = Math.round(OCR_WIDTH * 1.25)
    if (
      coarseW >= retryWidth && ocrSignal.orientation === 0 &&
      structuralSignal.orientation === 180 && structuralSignal.confidence > 0 &&
      tess.orientation === 180 && tess.confidence > 0 &&
      combined > ocrSignal.confidence && combined < MIN_CONFIDENCE_OCR_PAIR_SUM
    ) {
      const retry = await timed(tctx("orient.tesseract"), async () => {
        const page = await sharp(coarseRotatedBuf).resize(retryWidth).png().toBuffer()
        const inverted = await sharp(page).rotate(180).png().toBuffer()
        const [normal, flipped] = await Promise.all([page, inverted].map(buffer =>
          detectWithTesseract(buffer, { timeoutMs: ORIENT_TESSERACT_TIMEOUT_MS }),
        ))
        if (!normal.length || !flipped.length) return null
        return buildOcrSignal(normal, flipped, "tesseract")
      }).catch(() => null)
      // A second read is still one voter. Never promote a conflicting read.
      if (retry?.orientation === 180 && retry.confidence > tess.confidence) {
        tess.confidence = (tess.confidence + retry.confidence) / 2
      }
    }
    signals.push(tess)
  }

  // Vote on 0 vs 180 refinement (on the coarse-rotated image). This is a
  // 0-vs-180 decision only, so drop any 90/270 signals: the structural
  // detector runs on the coarse-rotated buffer and can still report a
  // sideways verdict (e.g. a table whose column rules read as vertical
  // "staff lines") — that's noise for 0/180 refinement and a high-confidence
  // 90 would otherwise dominate the vote and skew the flip.
  const ocrFlip = vote(
    signals.filter(
      s => s.method !== "coarse" && (s.orientation === 0 || s.orientation === 180),
    ),
  )

  // Total orientation = coarse + OCR flip
  let totalOrientation = ((coarseOrientation + ocrFlip) % 360) as Orientation
  let winningLines = ocrFlip === 180 ? lines180 : lines0

  // ── 4-way OCR orientation fallback ──────────────────────────────
  // The coarse + 0/180 path only chooses between upright and upside-down: it
  // trusts an earlier stage to have resolved 90/270 from staff geometry. That
  // breaks on dense text/table pages (instrumentation "overview" pages, "Dear
  // Director" pages), whose grid lines make the structural detector report a
  // sideways axis in EVERY orientation, and on any music page the staff count
  // misjudges. A page left sideways shows ink but no words at 0/180, and reads
  // well once turned upright. So when neither 0 nor 180 yields real words we
  // OCR the two sideways rotations too and adopt the one that reads as words,
  // if it is far ahead of the other three (see OCR_SIDEWAYS_*).
  //
  // Running the probe is safe on a sparse page that is already upright (a
  // continuation page with a footer and a few dynamics): sideways it gives no
  // words at all, so nothing clears the floor. It costs two more OCR calls on
  // such a page.
  const uprightWords = Math.max(wordScore(lines0), wordScore(lines180))
  // Quarter turn the OCR fallback adds on top of the coarse rotation.
  let sidewaysTurn: 0 | 90 | 270 = 0
  if (uprightWords < OCR_SIDEWAYS_MIN_WORDS) {
    const [buf90, buf270] = await Promise.all([
      sharp(smallBuffer).rotate(90, { background: "#ffffff" }).png().toBuffer(),
      sharp(smallBuffer).rotate(270, { background: "#ffffff" }).png().toBuffer(),
    ])
    const [lines90, lines270] = await timed(tctx("orient.sideways-ocr"), () =>
      Promise.all([
        detectWithPaddle(buf90).catch((): PaddleLine[] => []),
        detectWithPaddle(buf270).catch((): PaddleLine[] => []),
      ]),
    )
    const candidates = [
      { offset: 0 as const, lines: lines0 },
      { offset: 90 as const, lines: lines90 },
      { offset: 180 as const, lines: lines180 },
      { offset: 270 as const, lines: lines270 },
    ]
      .map((c) => ({ ...c, score: wordScore(c.lines) }))
      .sort((a, b) => b.score - a.score)
    const best = candidates[0]
    const second = candidates[1]
    if (
      (best.offset === 90 || best.offset === 270) &&
      best.score >= OCR_SIDEWAYS_MIN_WORDS &&
      best.score >= OCR_SIDEWAYS_DOMINANCE * second.score
    ) {
      totalOrientation = ((coarseOrientation + best.offset) % 360) as Orientation
      winningLines = best.lines
      sidewaysTurn = best.offset
    }
  }

  // ── Skew detection ──────────────────────────────────────────────
  const ocrSkew = detectSkewFromOcrLines(winningLines)

  // Variance detection at OCR resolution for staff-line detail. It must see
  // the page the way it will be stored, so a page the OCR fallback turned
  // sideways is turned here too (a half turn does not change the angle).
  const skewInput = sidewaysTurn === 0
    ? sharp(smallBuffer)
    : sharp(smallBuffer).rotate(sidewaysTurn, { background: "#ffffff" })
  const { data: ocrGrayData, info: ocrGrayInfo } = await skewInput
    .grayscale()
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true })
  const ocrW = ocrGrayInfo.width
  const ocrH = ocrGrayInfo.height

  const ocrGray = new Uint8Array(
    ocrGrayData.buffer,
    ocrGrayData.byteOffset,
    ocrGrayData.length,
  )

  const { profiles: ocrProfiles } = computeCropWithProfiles(ocrGray, ocrW, ocrH)
  const skewDeg = skewCorrection(
    detectSkewByVariance(ocrGray, ocrW, ocrH, ocrProfiles),
    ocrSkew,
    imageType,
  )

  // ── Apply combined rotation ─────────────────────────────────────
  const correctedBuffer = await turnPage(input, totalOrientation, skewDeg)

  if (correctedBuffer === null) {
    return {
      outputBuffer: typeof input === "string" ? await readFile(input) : input,
      analysis: {
        coarseOrientation,
        correction: 0,
        skewDeg: 0,
        corrected: false,
        signals,
        isBlank: false,
        imageType,
      },
      ocrLines: winningLines,
      ocrImageWidth: ocrW,
    }
  }

  return {
    outputBuffer: correctedBuffer,
    analysis: {
      coarseOrientation,
      correction: totalOrientation,
      skewDeg,
      corrected: true,
      signals,
      isBlank: false,
      imageType,
    },
    ocrLines: winningLines,
    ocrImageWidth: ocrW,
  }
}

/**
 * Turn a scan upright and straight, as `orient` found it should be: `orient`
 * does it with the angles it just measured, and a stored page is made again
 * from its source scan with the angles kept in `clean_analysis`. Null when the
 * page is right as it is.
 */
export async function turnPage(
  input: string | Buffer,
  orientation: number,
  skewDeg: number,
): Promise<Buffer | null> {
  if (orientation === 0 && Math.abs(skewDeg) <= 0.05) return null
  return sharp(input)
    .rotate(orientation + skewDeg, { background: "#ffffff" })
    .png({ compressionLevel: 9 })
    .toBuffer()
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Cut the scan down to its content box. `crop` is in the analysis frame
 * (`scale` × the original size); the scan is returned as is when the box
 * already covers it or is empty.
 */
export async function cutToContent(
  buf: Buffer,
  width: number,
  height: number,
  crop: { left: number; top: number; width: number; height: number },
  scale: number,
): Promise<Buffer> {
  const left = Math.max(0, Math.floor(crop.left / scale))
  const top = Math.max(0, Math.floor(crop.top / scale))
  const cutWidth = Math.min(width - left, Math.ceil(crop.width / scale))
  const cutHeight = Math.min(height - top, Math.ceil(crop.height / scale))
  if (cutWidth <= 0 || cutHeight <= 0) return buf
  if (cutWidth === width && cutHeight === height) return buf
  return sharp(buf).extract({ left, top, width: cutWidth, height: cutHeight }).png().toBuffer()
}

function emptyAnalysis(): OrientAnalysis {
  return {
    coarseOrientation: 0,
    correction: 0,
    skewDeg: 0,
    corrected: false,
    signals: [],
    isBlank: true,
    imageType: "sheet",
  }
}

/** Blurred staves can produce many low-confidence strings upside down.
 * Require some readable text before trusting the relative character count. */
export function hasReadableText(lines: PaddleLine[]): boolean {
  return lines.some(line => line.mean >= 0.5 && /[\p{L}\p{N}]{2}/u.test(line.text))
}

/** Score an array of OCR lines: sum(mean * text.length) */
function scoreLines(lines: PaddleLine[]): number {
  return lines.reduce((sum, l) => sum + l.mean * l.text.length, 0)
}

/**
 * How much of the OCR output is real words: confidence × letters, counting
 * only runs of four letters or more. Loose characters, numbers and dynamics
 * ("mf", "sim.") score nothing, so music read the wrong way round scores
 * about 0 where scoreLines sees dozens of characters.
 */
export function wordScore(lines: PaddleLine[]): number {
  let score = 0
  for (const line of lines) {
    let letters = 0
    for (const word of line.text.match(/\p{L}{4,}/gu) ?? []) letters += word.length
    score += line.mean * letters
  }
  return score
}

/** Build an orientation signal from OCR comparison. */
function buildOcrSignal(
  lines0: PaddleLine[],
  lines180: PaddleLine[],
  method: "paddle-ocr" | "tesseract" = "paddle-ocr",
): OrientSignal {
  const score0 = scoreLines(lines0)
  const score180 = scoreLines(lines180)

  if (score0 === 0 && score180 === 0) {
    return { orientation: 0, confidence: 0, method }
  }

  const total = score0 + score180
  const diff = Math.abs(score180 - score0)
  const relConfidence = Math.min(1, diff / total)

  // Scale by absolute readability: a relative difference between two noise
  // readings (illegible page) carries no real orientation evidence. The ramp
  // silences the signal below READABILITY_LO and reaches full weight at
  // READABILITY_HI. See OCR_READABILITY_LO/HI.
  const readability = Math.max(
    0,
    Math.min(1, (total - OCR_READABILITY_LO) / (OCR_READABILITY_HI - OCR_READABILITY_LO)),
  )
  const confidence = relConfidence * readability

  if (score180 > score0) {
    return { orientation: 180, confidence, method }
  }

  return { orientation: 0, confidence, method }
}

/**
 * Vote on 0 vs 180 from OCR + structural signals.
 *
 * - If paddle and tesseract both register a verdict and agree, trust
 *   that consensus even when each is below the main threshold
 * - If three independent signals unanimously agree, trust that even
 *   when each is below the OCR-consensus floor
 * - If both other credible signals agree → use that
 * - If they disagree → prefer OCR (direct text readability signal)
 * - Signals below MIN_CONFIDENCE are ignored
 */
export function vote(signals: OrientSignal[]): Orientation {
  // OCR-pair consensus: two independent OCR engines agreeing carries more
  // weight than a single non-OCR signal that barely cleared MIN_CONFIDENCE.
  // Each engine must register some non-zero verdict (so a "no data"
  // confidence of 0 doesn't coincidentally pair with a noise reading
  // on the other engine) and the SUM of their confidences must clear
  // the consensus floor. Summing instead of requiring each ≥ floor
  // makes the rule robust to tesseract's well-known low scoring on
  // music notation: a confident paddle reading (0.15+) easily carries
  // a fainter tesseract agreement (0.05-0.10) over the bar.
  const paddleSignal = signals.find((s) => s.method === "paddle-ocr")
  const tessSignal = signals.find((s) => s.method === "tesseract")
  if (
    paddleSignal &&
    tessSignal &&
    paddleSignal.confidence > 0 &&
    tessSignal.confidence > 0 &&
    paddleSignal.confidence + tessSignal.confidence >= MIN_CONFIDENCE_OCR_PAIR_SUM &&
    paddleSignal.orientation === tessSignal.orientation
  ) {
    return paddleSignal.orientation
  }

  // Unanimous-low-confidence consensus: on continuation pages with very
  // sparse text (a few dynamics, rehearsal-mark letters, footer), every
  // signal can land below the OCR-pair sum floor while still agreeing
  // on the same orientation. Three independent methods — paddle-OCR
  // text readability, tesseract text readability, and the structural
  // Sobel/text-gravity heuristic — unanimously calling the same flip
  // is itself a high-confidence verdict even when each individual
  // confidence is weak. Each signal must still register a verdict
  // (confidence > 0) so that "no data" entries don't count toward
  // the consensus.
  const structSignal = signals.find((s) => s.method === "structural")
  if (
    paddleSignal &&
    tessSignal &&
    structSignal &&
    paddleSignal.confidence > 0 &&
    tessSignal.confidence > 0 &&
    structSignal.confidence > 0 &&
    paddleSignal.orientation === tessSignal.orientation &&
    paddleSignal.orientation === structSignal.orientation
  ) {
    return paddleSignal.orientation
  }

  // Majority-of-two consensus, fallback for low-confidence cases only:
  // any two of (paddle, tesseract, structural) agreeing on the same
  // non-zero orientation outvotes the third when the dissenter's
  // confidence is weaker than the agreeing pair's combined confidence.
  // Gated on paddle being below the credibility floor so that a
  // credible paddle reading is not silently overruled by a
  // low-confidence tess + struct combination — paddle is the most
  // reliable single signal in this pipeline, and when it clears
  // MIN_CONFIDENCE the disagreement is resolved by the credible-path
  // OCR-preference rule below. Handles the case where ALL signals
  // are weak but two of them agree (observed: n7myKHBfU3Q79MyOKDG7O
  // 184530 side 5, paddle 0.086/0 vs tesseract 0.128/180 +
  // structural 0.018/180, sum 0.146 > 0.086 and paddle < 0.15).
  if (
    paddleSignal &&
    tessSignal &&
    structSignal &&
    paddleSignal.confidence < MIN_CONFIDENCE
  ) {
    const triples: Array<[OrientSignal, OrientSignal, OrientSignal]> = [
      [paddleSignal, tessSignal, structSignal],
      [paddleSignal, structSignal, tessSignal],
      [tessSignal, structSignal, paddleSignal],
    ]
    for (const [a, b, dissent] of triples) {
      if (a.confidence <= 0 || b.confidence <= 0) continue
      if (a.orientation !== b.orientation) continue
      const agreeSum = a.confidence + b.confidence
      if (agreeSum < MIN_CONFIDENCE_OCR_PAIR_SUM) continue
      if (dissent.confidence >= agreeSum) continue
      return a.orientation
    }
  }

  const credible = signals.filter((s) => s.confidence >= MIN_CONFIDENCE)

  if (credible.length === 0) return 0

  if (credible.length === 1) {
    return credible[0].orientation
  }

  // Both credible — check agreement
  if (credible[0].orientation === credible[1].orientation) {
    return credible[0].orientation
  }

  // Disagreement — prefer OCR signal
  const ocrSignal = credible.find((s) => s.method === "paddle-ocr" || s.method === "tesseract")
  if (ocrSignal && ocrSignal.confidence >= MIN_CONFIDENCE) {
    return ocrSignal.orientation
  }

  // Fallback to highest confidence
  const sorted = credible.sort((a, b) => b.confidence - a.confidence)
  return sorted[0].orientation
}
