import type { ParseResult, ConfidenceDetail, Clef, InstrumentEntry } from "./types.js"
import { extractCredits } from "./credits.js"
import { matchInstruments, findPartTranspositionKey, hasVariableClef, type LineGeometry } from "./instruments.js"
import { classifyPage } from "./classify.js"
import { FLEX_SERIES_LINE, readScoreLayout } from "./score.js"
import { readFlexPart } from "./flex.js"
import { getInstrumentGroup } from "./groups.js"
import { isMovementTitle } from "./movement.js"
import { turnedStaffLabels } from "./turned.js"

// Cover pages often render the target-ensemble or series label much larger
// than the actual song title (a big "Concert Band" banner above a modest
// title). These designations are never the song title — strip them from
// title candidates so the height-based selector can't latch onto them.
const ENSEMBLE_DESIGNATION_PATTERN =
  /^\s*(?:for\s+)?(?:concert|symphonic|wind|brass|marching|fanfare|school|military|jazz|big|stage|string|youth)[\s-]*(?:band|ensemble|orchestra|choir|korps)\s*$|^\s*(?:janitsjar(?:orkester)?|brassband|musikkorps|skolekorps|korps|partitur|orchestra|orkester|full\s*score|conductor(?:'?s)?\s*score|grade\s*\d+(?:[.,]\d+)?)\s*$/i

/** The bare name of a flex series ("FLEX-7", "Flex 4"), as the whole line. */
const FLEX_SERIES_NAME = /^\W*flex(?:ible|ibel)?[\s-]*(?:\d|band)?\W*$/iu

const TITLE_SIZE_RATIO = 1.5

const COPYRIGHT_PATTERN = /^\(c\)|^©|^copyright\b/i
const TEMPO_PATTERN = /^[\u2669\u266A\u266B\u266C]|^tempo|^bpm\s*[=:]/i

/**
 * A title printed twice on one page is the title, whatever else is larger.
 * Seen on a two-page cover spread (a dealer's sample cover next to the
 * publisher's score cover): the dealer's logo ("HeBu") was the tallest line,
 * while the song title stood on both halves. Only lines of two or more words
 * and 8 or more letters count, so a repeated tempo word or "rit." does not,
 * and only at title size (TITLE_SIZE_RATIO times the median line height):
 * a score page prints its tempo marks and dynamics on every staff.
 * Returns the index (into `lines`) of the tallest line of the repeated text
 * whose tallest line is tallest, or undefined.
 */
function repeatedTitle(
  lines: string[],
  candidates: number[],
  heightOf: (i: number) => number,
  centerYOf: (i: number) => number | undefined,
): number | undefined {
  const byText = new Map<string, number[]>()
  for (const i of candidates) {
    const key = lines[i].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    if (key.split(" ").length < 2 || letterCount(key) < 8) continue
    const same = byText.get(key)
    if (same) same.push(i)
    else byText.set(key, [i])
  }
  const heights = candidates.map(heightOf).sort((a, b) => a - b)
  const median = heights[Math.floor(heights.length / 2)]
  if (!(median > 0)) return undefined
  let best: number | undefined
  for (const indices of byText.values()) {
    if (indices.length < 2 || !printedApart(indices, heightOf, centerYOf)) continue
    const tallest = indices.reduce((a, b) => (heightOf(b) > heightOf(a) ? b : a))
    // Title-sized: well above the page's usual text, as a title is.
    if (heightOf(tallest) < median * TITLE_SIZE_RATIO) continue
    if (best === undefined || heightOf(tallest) > heightOf(best)) best = tallest
  }
  return best
}

/**
 * Two of the lines sit at different places on the page. The extract stage
 * merges several OCR passes, which can return one printed line twice at the
 * same place; that is not a title printed twice. Without positions, trust it.
 */
function printedApart(
  indices: number[],
  heightOf: (i: number) => number,
  centerYOf: (i: number) => number | undefined,
): boolean {
  for (const a of indices) {
    for (const b of indices) {
      const ya = centerYOf(a)
      const yb = centerYOf(b)
      if (a === b) continue
      if (ya === undefined || yb === undefined) return true
      if (Math.abs(ya - yb) > Math.max(heightOf(a), heightOf(b))) return true
    }
  }
  return false
}

/**
 * The name of the book or suite, printed above the movement the title pick
 * landed on: the first page of a part in a song book reads "12 Easy Christmas
 * Songs" and right under it "1. O Come, All Ye Faithful", and the movement
 * can be the larger line. A line above the movement that is no movement
 * itself, at least as tall, with two or more words and 8 or more letters (as
 * for `repeatedTitle`: a part label or a tempo word is shorter). Returns its
 * index, or undefined when the pick is no movement or nothing stands above it.
 */
function bookTitle(
  lines: string[],
  candidates: number[],
  picked: number,
  heightOf: (i: number) => number,
): number | undefined {
  if (!isMovementTitle(lines[picked]) || !(heightOf(picked) > 0)) return undefined
  const above = candidates.filter((i) => {
    if (i >= picked || isMovementTitle(lines[i]) || heightOf(i) < heightOf(picked)) return false
    const words = lines[i].split(/\s+/).filter((w) => letterCount(w) > 0)
    return words.length >= 2 && letterCount(lines[i]) >= 8
  })
  if (above.length === 0) return undefined
  return above.reduce((a, b) => (heightOf(b) > heightOf(a) ? b : a))
}

/** Count ASCII / Latin-1 letters in a string. */
function letterCount(s: string): number {
  let n = 0
  for (const ch of s) {
    if (/[\p{L}]/u.test(ch)) n++
  }
  return n
}

export interface PageFiling {
  title: string
  arranger: string
  instrument: string
  key: string
  voice: number
}

/** Alternate text source for instrument matching (e.g. spatially unfiltered OCR). */
export interface InstrumentSource {
  text: string
  lineHeights?: number[]
  lineYPositions?: number[]
  /** Line positions (page pixels), parallel to the lines of `text`, so
   *  multi-column instrument lists are read column by column. */
  geometry?: LineGeometry
  /** The lines OCR read with the page turned (`TurnedLine`): staff labels
   *  printed on their side, among noise. */
  turnedLines?: readonly string[]
}

/**
 * Instruments the unfiltered OCR finds only inside the music, beside a part
 * label the header already names, are cues ("Cl. 2", "Tbn." printed over a
 * cue passage) up to this many. A full score labels every staff, so it names
 * more. On 2026-11-16 two cues made The Polar Express's Alto Sax 2 page 2 an
 * overview page (3 instruments), and its voice went missing.
 */
const MAX_CUE_NAMES = 3

/** A part page prints its label in the header: within this share of the page
 *  from the top (the Polar Express labels sat at 4%). */
const HEADER_LABEL_MAX_Y = 0.15

/** An abbreviated name ("Picc.", "Bsn.", "Cl. 2"): a score's staff label or a
 *  cue, never how a part page names itself in its header. */
const ABBREVIATED_NAME = /\b[a-z]{1,5}\.(?![a-z])/i

/** Initials in brackets after a label: "(B.B.)" (brass band, treble clef),
 *  "(T.C.)", "(B.C.)". A clef note on a written-out label, no abbreviated name. */
const BRACKETED_INITIALS = /\(\s*(?:[a-z]\.\s*){1,3}\)/gi

const isAbbreviated = (raw: string): boolean => ABBREVIATED_NAME.test(raw.replace(BRACKETED_INITIALS, ""))

const nameParts = (entry: InstrumentEntry): string[] => entry.name.split("+")

/**
 * Whether the filtered lines named the page's own part: every instrument they
 * found sits in the header and is written out. On a score page whose staves
 * the music-region filter missed, the filtered lines hold abbreviated staff
 * labels further down ("Bsn." at 20%, "A. Saxes" at 40%), which are no label.
 */
function isHeaderLabel(
  filtered: { entries: InstrumentEntry[]; matchedIndices: Set<number>; distinctNames: number },
  yPositions: number[] | undefined,
): boolean {
  // A flex part's "Part 7 in C" names no instrument: it is no label that
  // could tell the page's part from cues ("Bass Trombone/String Bass" beside
  // it was read as a credit in the header text, Pie Jesu 2026-11-30).
  if (filtered.entries.length === 0 || filtered.distinctNames === 0 || !yPositions) return false
  const inHeader = [...filtered.matchedIndices].every((i) => (yPositions[i] ?? 1) <= HEADER_LABEL_MAX_Y)
  return inHeader && filtered.entries.every((e) => !isAbbreviated(e.raw))
}

/**
 * The instruments of a page whose filtered (header) text found `filtered`
 * and whose unfiltered text found more, `raw`. The raw reading wins: it may
 * have read the whole label (a shared part, a folded percussion list) or a
 * score's staff labels. But when the header names the page's part and the
 * extra names share nothing with it and are few, they are cues inside the
 * music: keep the raw entries that read the header's label and drop the cues.
 */
function withoutCues(raw: InstrumentEntry[], filtered: InstrumentEntry[], headerLabel: boolean): InstrumentEntry[] {
  if (!headerLabel) return raw
  const labelNames = new Set(filtered.flatMap(nameParts))
  // A percussion label lists its own equipment around it: "MALLET PERCUSSION"
  // over "Marimba, Xylophone, Bells" is one part, whichever line the header
  // kept (Mambo, 2026-11-16).
  const percussionLabel = filtered.every((e) => getInstrumentGroup(e.name) === "slagverk")
  const isLabel = (e: InstrumentEntry) =>
    nameParts(e).some((n) => labelNames.has(n)) || (percussionLabel && getInstrumentGroup(e.name) === "slagverk")
  const cueNames = new Set(raw.filter((e) => !isLabel(e)).map((e) => e.name))
  if (cueNames.size > MAX_CUE_NAMES) return raw
  const label = raw.filter(isLabel)
  return label.length > 0 ? label : filtered
}

/** Pick the geometry of the non-empty lines kept at `indices`. */
function geometryAt(indices: number[], geometry: LineGeometry | undefined): LineGeometry | undefined {
  if (!geometry) return undefined
  return {
    centerX: indices.map((i) => geometry.centerX[i]),
    centerY: indices.map((i) => geometry.centerY[i]),
    heights: indices.map((i) => geometry.heights[i]),
  }
}

/**
 * `lineGeometry` is parallel to the lines of `raw`, like `lineHeights`.
 */
export function parse(
  raw: string,
  lineHeights?: number[],
  lineYPositions?: number[],
  instrumentSource?: InstrumentSource,
  pageClef?: Clef,
  lineGeometry?: LineGeometry,
): ParseResult {
  const allLines = raw.split("\n").map((l) => l.trim())
  // Track original indices so lineHeights (which maps to raw split lines) stays aligned
  const originalIndices: number[] = []
  const lines: string[] = []
  for (let i = 0; i < allLines.length; i++) {
    if (allLines[i]) {
      lines.push(allLines[i])
      originalIndices.push(i)
    }
  }

  // Phase 1: Credits
  const { credits, matchedIndices: creditIndices } = extractCredits(lines)

  // Phase 2: Instruments
  // When an instrumentSource is provided (spatially unfiltered OCR lines), use it
  // for instrument matching. This allows detection of instrument labels on
  // conductor-score pages where they sit inside music regions and were filtered
  // from the primary OCR text. Fall back to the filtered text if the raw source
  // yields fewer results (e.g. text-only overview pages where filtering helps).
  const remainingForInstruments = lines.map((line, i) =>
    creditIndices.has(i) ? "" : line
  )
  const filteredYPositions = lineYPositions
    ? originalIndices.map((oi) => lineYPositions[oi])
    : undefined
  const filteredResult = matchInstruments(
    remainingForInstruments,
    filteredYPositions,
    geometryAt(originalIndices, lineGeometry),
  )

  let instruments = filteredResult.entries
  let instrumentIndices = filteredResult.matchedIndices
  // The layout of the names (staff labels or a list) is read on every line
  // of the page when the unfiltered lines are there: a score's labels sit
  // inside its music and a list's heading can sit low on the page.
  let layout = readScoreLayout(
    lines,
    filteredResult.matchedIndices,
    geometryAt(originalIndices, lineGeometry),
    filteredYPositions,
  )
  let flexPart = readFlexPart(lines, filteredYPositions)

  if (instrumentSource) {
    const rawAllLines = instrumentSource.text.split("\n").map((l) => l.trim())
    const rawOriginalIndices: number[] = []
    const rawLines: string[] = []
    for (let i = 0; i < rawAllLines.length; i++) {
      if (rawAllLines[i]) {
        rawLines.push(rawAllLines[i])
        rawOriginalIndices.push(i)
      }
    }
    const rawYPositions = instrumentSource.lineYPositions
      ? rawOriginalIndices.map((oi) => instrumentSource.lineYPositions![oi])
      : undefined
    const rawResult = matchInstruments(
      rawLines,
      rawYPositions,
      geometryAt(rawOriginalIndices, instrumentSource.geometry),
    )
    layout = readScoreLayout(
      rawLines,
      rawResult.matchedIndices,
      geometryAt(rawOriginalIndices, instrumentSource.geometry),
      rawYPositions,
    )
    flexPart = readFlexPart(rawLines, rawYPositions)

    // Use the source that found more distinct instruments. A shared part or
    // a folded percussion label counts by every instrument its label names,
    // so the source that read the whole label wins over one that read a
    // single line of it.
    if (rawResult.distinctNames > filteredResult.distinctNames) {
      instruments = withoutCues(rawResult.entries, filteredResult.entries, isHeaderLabel(filteredResult, filteredYPositions))
      // Raw indices don't map to the filtered lines array, so clear them
      // to avoid incorrectly excluding lines from title detection
      instrumentIndices = new Set<number>()
    }
  }

  // A score that prints its staff labels on their side: the page's OCR read
  // none of them, the turned passes did. They make the page a score, as
  // labels down the left margin do, and their instruments join the page's.
  const turned = turnedStaffLabels(instrumentSource?.turnedLines ?? [])
  if (turned.length > 0 && !layout.instrumentList) {
    layout = { ...layout, staffLabels: true }
    const named = new Set(instruments.map((e) => e.name))
    for (const entry of turned) {
      if (named.has(entry.name)) continue
      named.add(entry.name)
      instruments = [...instruments, entry]
    }
  }

  // A flex score's staves are parts that several instruments may play ("3 in
  // C", "PART 3"). What it names beside them ("Fl./Ob.", "J.B.", a misread
  // sign) is not the list of the set's voices: read as one, it made voices
  // that no part page fills.
  // The info sheet of a flex series names who may play each part, which is no
  // list of the set's voices either.
  if (layout.seriesSheet || (layout.partStaves && !layout.instrumentList)) instruments = []

  // Apply the page-clef hint (from template matching against the actual staff
  // system) as a fallback for entries with no clef from OCR. Only fires when
  // the page resolves to a single instrument name — on multi-instrument
  // conductor scores the first staff's clef belongs to flute/piccolo, not to
  // the low-brass entries below it.
  instruments = attachPageClef(instruments, pageClef)

  // Brass-band / flex part pages carry the transposition on a separate
  // "Part N in <key>" line below the instrument name; per-line alias matching
  // never associates it with the entry. Fill it in for single-instrument
  // pages (the layout that actually uses these markers) so different
  // transpositions of one part don't collapse into a single dedupe slot.
  // Scan both the filtered lines and the unfiltered instrument source — on a
  // notation-heavy part page the part marker survives only in the raw OCR.
  const partKeyLines = instrumentSource
    ? lines.concat(instrumentSource.text.split("\n").map((l) => l.trim()))
    : lines
  instruments = attachPartKey(instruments, partKeyLines)

  // Phase 3: Title — prefer the significantly largest text, else first remaining line
  const usedIndices = new Set([...creditIndices, ...instrumentIndices])
  const titleLike = (i: number) =>
    lines[i].length > 1 &&
    !COPYRIGHT_PATTERN.test(lines[i]) &&
    !TEMPO_PATTERN.test(lines[i]) &&
    !ENSEMBLE_DESIGNATION_PATTERN.test(lines[i]) &&
    // Reject OCR artifacts dominated by digits / punctuation (e.g. "206/",
    // catalog numbers, bar-count fragments). A real title has letters.
    letterCount(lines[i]) >= 2
  const titleCandidates = lines.map((_, i) => i).filter((i) => !usedIndices.has(i) && titleLike(i))
  // A line the instrument matcher took only together with the label under
  // it ("12 Easy Christmas Songs" over "(3rd) Bb Clarinet") names no
  // instrument itself: it can still be a book's title (`bookTitle`).
  const bookCandidates = lines
    .map((_, i) => i)
    .filter((i) => !creditIndices.has(i) && titleLike(i))
    .filter((i) => !instrumentIndices.has(i) || matchInstruments([lines[i]]).entries.length === 0)

  const heightOf = (i: number) => lineHeights?.[originalIndices[i]] ?? 0
  let titleIndex: number | undefined
  const repeated = repeatedTitle(lines, titleCandidates, heightOf, (i) => lineGeometry?.centerY?.[originalIndices[i]])
  if (repeated !== undefined) {
    titleIndex = repeated
  } else if (titleCandidates.length > 0) {
    // A line all in brackets is the subtitle or the source of the title
    // ("(From Walt Disney's THE HUNCHBACK OF NOTRE DAME)" above the title).
    titleIndex = titleCandidates.find((i) => !/^\(.*\)$/.test(lines[i])) ?? titleCandidates[0]
    if (lineHeights && titleCandidates.length > 1) {
      // Find the candidate with the largest height
      const candidateHeights = titleCandidates.map(heightOf)
      const maxIdx = candidateHeights.indexOf(Math.max(...candidateHeights))
      const others = candidateHeights.filter((_, i) => i !== maxIdx)
      const othersSorted = others.sort((a, b) => a - b)
      const median = othersSorted[Math.floor(othersSorted.length / 2)]
      // If the tallest line is significantly larger (>1.3x median of others), use it
      if (median > 0 && candidateHeights[maxIdx] > median * 1.3) titleIndex = titleCandidates[maxIdx]
    }
  }
  if (titleIndex !== undefined) titleIndex = bookTitle(lines, bookCandidates, titleIndex, heightOf) ?? titleIndex
  const picked = titleIndex === undefined ? "" : lines[titleIndex]
  // The sheet's largest line is often the name of the series, or a paragraph
  // about it that OCR read as one tall line. Taking the next largest would
  // name a song after a line of prose.
  const namesSeries = FLEX_SERIES_NAME.test(picked) || FLEX_SERIES_LINE.test(picked)
  const title = layout.seriesSheet && namesSeries ? "" : picked

  // Phase 4: Confidence
  const titleScore = title ? 1 : 0
  const creditsScore =
    credits.composers.length > 0 ||
    credits.lyricists.length > 0 ||
    credits.arrangers.length > 0 ||
    credits.recordingArtists.length > 0
      ? 1
      : 0
  const instrumentsScore = instruments.length > 0 ? 1 : 0
  const overall = (titleScore + creditsScore + instrumentsScore) / 3

  const confidence: ConfidenceDetail = {
    overall,
    title: titleScore,
    credits: creditsScore,
    instruments: instrumentsScore,
  }

  const pageType = classifyPage(title, credits, instruments, raw, layout)

  return {
    title,
    credits,
    instruments,
    confidence,
    pageType,
    raw,
    ...(flexPart ? { flexPart } : {}),
    ...(layout.partCount ? { flexPartCount: layout.partCount } : {}),
  }
}

/**
 * Only instruments with T.C. and B.C. editions (`hasVariableClef`) take the
 * template-detected page clef: there the clef is a real disambiguator. Every
 * other instrument has a fixed clef implied by its family; stamping a
 * template-detected clef on those just risks overwriting the implicit answer
 * with a stray glyph misread (e.g. a flute page picking up "bass" from a
 * decorative element). The editions are treble and bass only, so a "c" or
 * "percussion" reading is a misread that would split one part in two (page 2
 * of a euphonium part filed apart from its B.C. page 1).
 */
function attachPageClef(entries: InstrumentEntry[], pageClef: Clef | undefined): InstrumentEntry[] {
  if ((pageClef !== "treble" && pageClef !== "bass") || entries.length === 0) return entries
  const distinctNames = new Set(entries.map((e) => e.name))
  if (distinctNames.size !== 1) return entries
  const [name] = distinctNames
  if (!hasVariableClef(name)) return entries
  return entries.map((e) => (e.clef ? e : { ...e, clef: pageClef }))
}

/**
 * Apply a page-level "Part N in <key>" transposition marker to entries that
 * lack a key of their own. Restricted to pages resolving to a single distinct
 * instrument name — the same guard `attachPageClef` uses — because the marker
 * is a single-part-page convention; blanketing a multi-instrument conductor
 * score with one key would be wrong. Never overrides a key already read from
 * the instrument-name line (e.g. "Eb Clarinet" keeps Eb).
 */
function attachPartKey(entries: InstrumentEntry[], lines: readonly string[]): InstrumentEntry[] {
  if (entries.length === 0) return entries
  if (new Set(entries.map((e) => e.name)).size !== 1) return entries
  if (entries.every((e) => e.key)) return entries
  const partKey = findPartTranspositionKey(lines)
  if (!partKey) return entries
  return entries.map((e) => (e.key ? e : { ...e, key: partKey }))
}

export function toPageFiling(result: ParseResult, instrumentIndex = 0): PageFiling {
  const arranger = result.credits.arrangers[0] ?? ""
  const entry = result.instruments[instrumentIndex]
  return {
    title: result.title,
    arranger,
    instrument: entry?.name ?? "",
    key: entry?.key ?? "",
    voice: entry?.voice ?? 1,
  }
}
