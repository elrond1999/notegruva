import { computeDHash, hammingDistance, DHASH_THRESHOLD } from "@notegruva/image"
import { textSimilarity, normalizeOcrText, TEXT_SIMILARITY_THRESHOLD, TEXT_SIMILARITY_THRESHOLD_RELAXED, TEXT_NEAR_IDENTICAL } from "../../text/similarity.js"
import { detectBoilerplateLines, stripBoilerplateLines } from "../../text/boilerplate.js"
import type { InstrumentEntry } from "@notegruva/parser"
import { matchScorePages, readScorePage, type PageBox, type ScorePage } from "./score-page-match.js"
import { pickPageInstrument } from "./analyze-stage.js"
import { pageDifference, readPageIdentity } from "../page-identity.js"

/**
 * After boilerplate-stripping, if either page in a pair has fewer than this
 * many normalized characters left, fall back to strict thresholds (image
 * gate + 0.85 stripped text Dice). With almost nothing unique left, the
 * stripped Dice score is too unstable to drive a duplicate decision on its
 * own.
 */
const MIN_STRIPPED_LENGTH_FOR_FUZZY = 20

/**
 * Maximum dHash distance for an empty-vs-empty content-poor pair to be
 * marked a duplicate. With both stripped texts empty, textSimilarity is
 * tautologically 1.0 — the text gate carries no information at all and
 * the image hash is the only real signal. Two different instrument
 * back-sides commonly OCR to nothing but the publisher footer (which gets
 * stripped), and at 9 × 8 dHash their music notation can land within the
 * normal threshold of 5 by sheer luck of layout. Require a much tighter
 * image match here to limit empty/empty collapses to genuine rescans of
 * the same physical page.
 */
const EMPTY_STRIPPED_DHASH_MAX = 2

/**
 * Maximum dHash distance at which the TEXT_NEAR_IDENTICAL bypass is allowed
 * to override the normal image gate. The bypass exists for the case where
 * OCR text is so unambiguously identical that minor scan variability isn't
 * enough to call it different — but boilerplate stripping can also reduce
 * page 1 and page 2 of the same voice to just the shared instrument label,
 * scoring ~1.0 on the residual text. Two physical rescans of the same page
 * are essentially never more than a handful of bits apart at 9×8 dHash;
 * beyond this cap a near-identical stripped score is far more likely the
 * boilerplate-stripping false positive than a genuine rescan, so refuse
 * the bypass.
 */
const TEXT_ONLY_DHASH_MAX = DHASH_THRESHOLD * 2

/**
 * Two score pages are compared by where their OCR boxes sit
 * (`matchScorePages` in score-page-match.ts) only this close in image: a
 * guard on top of the match. On production on 2026-11-17 the six scan pairs
 * of the *Home for Christmas* score were 1 to 7 bits apart, and the two other
 * pages that came closest to a match (*Mambo* 0.26, *Rail Riffs* 0.24) were
 * 17 and 20 bits apart. Two scans cropped very differently are further apart
 * than this and stay two pages (*Den store stjerna*, page 1, 25 bits).
 */
const SCORE_DHASH_MAX = DHASH_THRESHOLD * 2

/**
 * The score-page match at which two score pages are one page scanned twice.
 * Production on 2026-11-17: scan pairs 0.31 to 0.46, other pages within
 * `SCORE_DHASH_MAX` bits at most 0.16.
 */
const SCORE_MATCH_MIN = 0.24

export interface DedupeFileInput {
  fileId: string
  ocrText: string
  /** Image buffer for computing dHash on the fly (used by tests).
   *  Production should pass imageHash instead for efficiency. */
  imageBuffer?: Buffer
  /** Pre-computed dHash hex string from the extract stage.
   *  Takes precedence over imageBuffer when present. */
  imageHash?: string
  /** Parsed instruments for this page, used to prevent false duplicates. */
  instruments?: InstrumentEntry[]
  /** Every line OCR read on the page, top to bottom (the extract stage's
   *  `rawLines`, text only). Its numbered titles and part lines say when two
   *  pages hold different music (`page-identity.ts`). */
  rawLines?: readonly string[]
  /**
   * Set only on a page the parser reads as a page of the full score: all its
   * OCR boxes with their places (the extract stage's `rawLines`). Two such
   * pages are also compared by where their boxes sit, see `SCORE_MATCH_MIN`.
   */
  scoreBoxes?: PageBox[]
}

export interface DedupeStageInput {
  files: DedupeFileInput[]
}

export interface DuplicatePair {
  fileId: string
  duplicateOfId: string
  textSimilarity: number
  imageDistance: number
  /** Set when the pair was made by the score-page box match: the match. */
  scoreMatch?: number
}

/** Canonical identity for an instrument entry: "name:key:voice" */
function instrumentId(entry: InstrumentEntry): string {
  return `${entry.name}:${entry.key}:${entry.voice}`
}

/** Two labels of one instrument that can be the same part: same key and
 *  voice, and the same clef when both print one. */
function sameVoice(a: InstrumentEntry, b: InstrumentEntry): boolean {
  return a.key === b.key && a.voice === b.voice && (a.clef === undefined || b.clef === undefined || a.clef === b.clef)
}

/**
 * Check if two files have distinct instrument identities: they are different
 * parts and never duplicates, even if visually similar. Two ways:
 *
 * - Both have instruments and the sets don't overlap.
 * - Each page's own label (`pickPageInstrument`, the voice the analysis
 *   gives the page) names the same instrument in another voice, key or clef
 *   ("Trombone 1" and "Trombone 2", "Baritone T.C." and "B.C.").
 *
 * The second rule is needed because the sets often overlap on a word that
 * is not a label: the parser reads "bells" in a song title ("The Bells of
 * Notre Dame") on every page of a medley. Page 1 of Trombone 1 and of
 * Trombone 2 then differ only in "1" and "2" (text 0.98, 4 bits apart) and
 * were paired, hiding page 1 of Trombone 2 (set `t3KMWoGHgsznH2yFjiPY8`,
 * 2026-11-19). Only the page's own label counts, not every entry: those
 * stray entries carry stray voices ("bells" 1 on one scan, 2 on the next).
 */
function hasDistinctInstruments(a: DedupeFileInput, b: DedupeFileInput): boolean {
  if (!a.instruments?.length || !b.instruments?.length) return false
  const aIds = new Set(a.instruments.map(instrumentId))
  if (b.instruments.every((inst) => !aIds.has(instrumentId(inst)))) return true
  const aLabel = pickPageInstrument(a.instruments)
  const bLabel = pickPageInstrument(b.instruments)
  return aLabel !== undefined && bLabel !== undefined && aLabel.name === bLabel.name && !sameVoice(aLabel, bLabel)
}

/**
 * Pairwise comparison of files within a note set.
 * Both text similarity ≥ threshold AND image distance ≤ threshold → flag as duplicate.
 * Two score pages (`scoreBoxes`) are also a duplicate when their OCR boxes
 * sit in the same places (`SCORE_MATCH_MIN`).
 * Later files (by array index) are duplicates of earlier ones.
 * Two pages that print different numbered titles or different part lines
 * (`pageDifference` in page-identity.ts) are never duplicates, whatever the
 * image and the text say.
 * Files with distinct instrument identities are never duplicates, except two
 * score pages that match by their boxes.
 */
export interface DedupeComparison {
  fileA: string
  fileB: string
  imageDistance: number
  /** Bigram Dice on text after set-wide boilerplate stripping. */
  textSimilarity: number
  /** Bigram Dice on raw OCR text, kept for debugging the strip effect. */
  rawTextSimilarity: number
  textThreshold: number
  distinctInstruments: boolean
  /** True when both pages had enough non-boilerplate text to use the
   *  stripped-Dice fuzzy path; false means strict thresholds were used. */
  strippedAvailable: boolean
  /** Both are score pages within `SCORE_DHASH_MAX` bits: how well their OCR
   *  boxes match (`matchScorePages`), or null when they could not be lined
   *  up. Absent on other pairs. */
  scoreMatch?: number | null
  /** `skipped-titles` and `skipped-part-lines`: the two pages print
   *  different numbered titles or part lines (`pageDifference`). */
  result:
    | "duplicate"
    | "skipped-titles"
    | "skipped-part-lines"
    | "skipped-instrument"
    | "skipped-image"
    | "skipped-text"
    | "skipped-already-dup"
}

export interface DedupeStageOutput {
  duplicates: DuplicatePair[]
  /** Detailed comparison log for every pair — useful for debugging. */
  comparisons: DedupeComparison[]
  /** Normalized OCR lines stripped before similarity scoring (the per-set
   *  template / boilerplate text). Surfaced for diagnosability. */
  boilerplateLines: string[]
}

export async function executeDedupeStage(
  input: DedupeStageInput,
): Promise<DedupeStageOutput> {
  // Use pre-computed hashes when available; fall back to computing from image buffers
  const hashes = await Promise.all(
    input.files.map((f) => {
      if (f.imageHash) return Promise.resolve(BigInt(`0x${f.imageHash}`))
      if (f.imageBuffer) return computeDHash(f.imageBuffer)
      throw new Error(`DedupeFileInput ${f.fileId} has neither imageHash nor imageBuffer`)
    }),
  )

  // Per-set boilerplate stripping. Set-wide repeated lines (publisher
  // footers, "arranged by …" credits, tempo headers) otherwise inflate
  // bigram Dice until pages with different musical content but the same
  // boilerplate look identical. Detect them once, strip from every page.
  // Only pages with text are counted: a page with none (compared by its
  // image alone) says nothing about which lines repeat, and counting it
  // would raise the bar for every line on the pages that have text.
  const boilerplate = detectBoilerplateLines(
    input.files.map((f) => f.ocrText).filter((text) => text.trim().length > 0),
  )
  const strippedTexts = input.files.map((f) => stripBoilerplateLines(f.ocrText, boilerplate))
  const strippedLengths = strippedTexts.map((t) => normalizeOcrText(t).length)

  // Score pages are read once for the box comparison, not once per pair.
  const scorePages: Array<ScorePage | undefined> = input.files.map((f) =>
    f.scoreBoxes ? readScorePage(f.scoreBoxes) : undefined,
  )

  // What each page prints that says which page it is, read once.
  const identities = input.files.map((f) =>
    readPageIdentity({ rawLines: f.rawLines ?? [], ocrText: f.ocrText, instruments: f.instruments ?? [] }),
  )

  const duplicateIds = new Set<string>()
  const duplicates: DuplicatePair[] = []
  const comparisons: DedupeComparison[] = []

  for (let i = 0; i < input.files.length; i++) {
    if (duplicateIds.has(input.files[i].fileId)) continue

    for (let j = i + 1; j < input.files.length; j++) {
      const fileA = input.files[i].fileId
      const fileB = input.files[j].fileId

      if (duplicateIds.has(fileB)) {
        comparisons.push({ fileA, fileB, imageDistance: -1, textSimilarity: -1, rawTextSimilarity: -1, textThreshold: -1, distinctInstruments: false, strippedAvailable: false, result: "skipped-already-dup" })
        continue
      }

      // Another song of the book, or another part: never one page scanned
      // twice, and no match below can overrule it. Every part of a song
      // book has one layout on all its pages, so the image says nothing.
      const difference = pageDifference(identities[i], identities[j])
      if (difference) {
        comparisons.push({ fileA, fileB, imageDistance: -1, textSimilarity: -1, rawTextSimilarity: -1, textThreshold: -1, distinctInstruments: false, strippedAvailable: false, result: difference === "numbered-titles" ? "skipped-titles" : "skipped-part-lines" })
        continue
      }

      const imgDist = hammingDistance(hashes[i], hashes[j])

      // Two pages of the full score: one page scanned twice when their OCR
      // boxes sit in the same places (score-page-match.ts). Before the
      // instrument guard, which on a score compares staff labels OCR read
      // differently, not two parts. When this does not pair them, the rules
      // below still may.
      const scoreA = scorePages[i]
      const scoreB = scorePages[j]
      const scoreMatch = scoreA && scoreB && imgDist <= SCORE_DHASH_MAX ? (matchScorePages(scoreA, scoreB) ?? null) : undefined
      if (scoreMatch != null && scoreMatch >= SCORE_MATCH_MIN) {
        const textSim = textSimilarity(strippedTexts[i], strippedTexts[j])
        const rawSim = textSimilarity(input.files[i].ocrText, input.files[j].ocrText)
        comparisons.push({ fileA, fileB, imageDistance: imgDist, textSimilarity: textSim, rawTextSimilarity: rawSim, textThreshold: -1, distinctInstruments: false, strippedAvailable: false, scoreMatch, result: "duplicate" })
        duplicates.push({ fileId: fileB, duplicateOfId: fileA, textSimilarity: textSim, imageDistance: imgDist, scoreMatch })
        duplicateIds.add(fileB)
        continue
      }
      const scoreField = scoreMatch === undefined ? {} : { scoreMatch }

      const distinct = hasDistinctInstruments(input.files[i], input.files[j])
      if (distinct) {
        comparisons.push({ fileA, fileB, imageDistance: -1, textSimilarity: -1, rawTextSimilarity: -1, textThreshold: -1, distinctInstruments: true, strippedAvailable: false, ...scoreField, result: "skipped-instrument" })
        continue
      }

      const rawTextSim = textSimilarity(
        input.files[i].ocrText,
        input.files[j].ocrText,
      )
      const strippedTextSim = textSimilarity(strippedTexts[i], strippedTexts[j])

      // Pair is "content-poor" when either side has almost nothing left
      // after boilerplate stripping. With so little unique signal, the
      // graduated-threshold relaxation isn't safe — drop into a strict
      // mode that requires both the image gate and a stripped-text Dice
      // ≥ TEXT_SIMILARITY_THRESHOLD (0.85). Raw text is intentionally
      // ignored: it's exactly the boilerplate-dominated signal we set
      // out to neutralize. When BOTH sides strip to nothing, textSim is
      // mechanically 1.0 (empty == empty in similarity.ts) and the text
      // gate stops being informative — tighten the image gate further
      // so the only collapses allowed in that corner are near-exact
      // image rescans.
      const strippedAvailable =
        Math.min(strippedLengths[i], strippedLengths[j]) >= MIN_STRIPPED_LENGTH_FOR_FUZZY

      if (!strippedAvailable) {
        const bothEmpty = strippedLengths[i] === 0 && strippedLengths[j] === 0
        const imageBudget = bothEmpty ? EMPTY_STRIPPED_DHASH_MAX : DHASH_THRESHOLD
        const imageFails = imgDist > imageBudget
        const textFails = strippedTextSim < TEXT_SIMILARITY_THRESHOLD
        if (imageFails || textFails) {
          comparisons.push({ fileA, fileB, imageDistance: imgDist, textSimilarity: strippedTextSim, rawTextSimilarity: rawTextSim, textThreshold: TEXT_SIMILARITY_THRESHOLD, distinctInstruments: false, strippedAvailable: false, ...scoreField, result: imageFails ? "skipped-image" : "skipped-text" })
          continue
        }
        comparisons.push({ fileA, fileB, imageDistance: imgDist, textSimilarity: strippedTextSim, rawTextSimilarity: rawTextSim, textThreshold: TEXT_SIMILARITY_THRESHOLD, distinctInstruments: false, strippedAvailable: false, ...scoreField, result: "duplicate" })
        duplicates.push({ fileId: fileB, duplicateOfId: fileA, textSimilarity: strippedTextSim, imageDistance: imgDist })
        duplicateIds.add(fileB)
        continue
      }

      // Near-identical text on the STRIPPED text is such a strong duplicate
      // signal that it bypasses the image gate entirely. Using stripped (not
      // raw) means shared boilerplate alone cannot trigger the bypass.
      // Still capped by TEXT_ONLY_DHASH_MAX so two physically different
      // pages don't collapse when stripping reduces both to the same short
      // instrument label.
      const textOnlyMatch =
        strippedTextSim >= TEXT_NEAR_IDENTICAL && imgDist <= TEXT_ONLY_DHASH_MAX

      if (!textOnlyMatch && imgDist > DHASH_THRESHOLD) {
        comparisons.push({ fileA, fileB, imageDistance: imgDist, textSimilarity: strippedTextSim, rawTextSimilarity: rawTextSim, textThreshold: -1, distinctInstruments: false, strippedAvailable: true, ...scoreField, result: "skipped-image" })
        continue
      }

      // Graduated threshold: linearly interpolate between relaxed (dHash 0)
      // and strict (dHash = DHASH_THRESHOLD). This avoids the cliff where
      // re-scans at dHash 3 suddenly jump from 0.5 to 0.85.
      const textThreshold = textOnlyMatch
        ? TEXT_NEAR_IDENTICAL
        : TEXT_SIMILARITY_THRESHOLD_RELAXED
          + (TEXT_SIMILARITY_THRESHOLD - TEXT_SIMILARITY_THRESHOLD_RELAXED)
          * (imgDist / DHASH_THRESHOLD)

      if (strippedTextSim < textThreshold) {
        comparisons.push({ fileA, fileB, imageDistance: imgDist, textSimilarity: strippedTextSim, rawTextSimilarity: rawTextSim, textThreshold, distinctInstruments: false, strippedAvailable: true, ...scoreField, result: "skipped-text" })
        continue
      }

      comparisons.push({ fileA, fileB, imageDistance: imgDist, textSimilarity: strippedTextSim, rawTextSimilarity: rawTextSim, textThreshold, distinctInstruments: false, strippedAvailable: true, ...scoreField, result: "duplicate" })
      duplicates.push({
        fileId: fileB,
        duplicateOfId: fileA,
        textSimilarity: strippedTextSim,
        imageDistance: imgDist,
      })
      duplicateIds.add(fileB)
    }
  }

  return { duplicates, comparisons, boilerplateLines: [...boilerplate] }
}
