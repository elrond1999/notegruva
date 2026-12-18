import type { InstrumentGroupKey, PageType } from "@notegruva/parser"
import { getInstrumentGroupDefinition } from "@notegruva/parser"
import { hammingDistance } from "@notegruva/image"
import { textSimilarity, normalizeOcrText } from "../../text/similarity.js"
import { cleanOcrCreditNames } from "../../credit-names.js"
import { detectBoilerplateLines } from "../../text/boilerplate.js"
import {
  arrangersAgree,
  arrangersConflict,
  normalizeNames,
  normalizeTitle,
  splitSegments,
  titlesMatch,
  usableTitle,
} from "../group-pages.js"

/**
 * Does an analyzed note set hold pages of more than one piece?
 *
 * One dropped PDF or one drop onto a set's page can hold two songs back to
 * back (docs/use-cases.md, UC-6b). Everything the pipeline then does assumes
 * one piece: one title, one cover, one overview, and the second song's "1st
 * Trumpet" is deduped away as a duplicate of the first song's. This stage
 * finds the boundaries between pieces so the director can be offered a
 * split, and so voice-dedupe can run per piece in the meantime.
 *
 * Pure: no I/O, deterministic. Fed from `run-analyze.ts` with data the
 * analysis already produced; no new OCR or VLM calls. See docs/spec.md,
 * *Batch ingestion* → *Moving some pages between sets*.
 *
 * Pages in a scan keep their source order, and the pieces in a scanned
 * binder are contiguous runs. So this is boundary finding over the page
 * sequence, not free clustering: candidate cuts come from where the title
 * changes, where a new cover appears, and where a voice slot recurs on a
 * physically different page. Each cut is then scored on the evidence the two
 * sides give, and cuts that are too weak, or that would leave a run shorter
 * than `minPagesPerPiece`, are merged away.
 */

export interface PieceClusterPageInput {
  fileId: string
  /** Source order. Earliest first. */
  sortOrder: number
  /** Tiebreak for equal sortOrder. Milliseconds since epoch. */
  createdAtMs?: number
  /** Title the parser read on the page ("" when none). */
  title: string
  pageType: PageType | null
  /** Arranger names the parser found on the page. */
  arrangers: string[]
  /** Voice slot of an instrument page (`voiceSlot` in apps/web/src/lib/voice-slot.ts: `${name}|${key}|${voice}`, plus the clef for an instrument with one fixed clef), else null. */
  slot: string | null
  /** Instrument group of the page's voice, for score order. */
  group?: InstrumentGroupKey
  /** 1-based physical page number within the voice. Undefined = page 1. */
  pageIndex?: number
  /** Full OCR text of the page, for footers and text similarity. */
  ocrText: string
  /** dHash hex from the extract stage. Pages without one fall back to text. */
  imageHash?: string
}

export interface PieceClusterOptions {
  /** A piece needs this many pages before it is suggested. Default 3. */
  minPagesPerPiece?: number
  /** Boundary score at or above which a cut stands. Default 0.65. */
  confidenceThreshold?: number
  /** dHash distance above which two pages in one slot are different sheets,
   *  not a rescan. Default 15, the same gap voice-dedupe uses. */
  dhashThreshold?: number
}

export interface PieceCluster {
  /** Page ids in source order. */
  fileIds: string[]
  /** The title the piece's pages print, or "" when none was read. */
  titleGuess: string
  /** The weakest boundary this piece is cut by, 0 to 1. */
  confidence: number
}

/** What a boundary was scored on. Each field is its contribution. */
export interface PieceBoundaryEvidence {
  title: number
  cover: number
  collisions: number
  arrangers: number
  footer: number
  restart: number
  /** The sum, clamped to [0, 1]. 0 when the titles on both sides match. */
  score: number
}

export interface PieceBoundary {
  /** The last page before the cut. */
  afterFileId: string
  evidence: PieceBoundaryEvidence
}

export interface PieceClusterStageInput {
  pages: PieceClusterPageInput[]
}

export interface PieceClusterStageOutput {
  /** Two or more pieces when a split is suggested, otherwise empty. */
  pieces: PieceCluster[]
  /** The cuts between the pieces, for logging. Empty with no suggestion. */
  boundaries: PieceBoundary[]
}

const DEFAULT_MIN_PAGES = 3
const DEFAULT_THRESHOLD = 0.65
const DEFAULT_DHASH_THRESHOLD = 15

/** Minimum trimmed OCR length for a text comparison to say anything. */
const MIN_TEXT_LEN = 10
/** Text similarity below which two hash-less pages in one slot are different sheets. */
const DISTINCT_TEXT_SIMILARITY = 0.5

// Evidence weights. Guesses from the fixtures, checked against the done
// production sets of 2026-10-25 (none of which held two pieces): a title
// change alone (0.5) never fires, a title change with a second cover or
// with recurring voice slots does, and voice collisions with a footer of
// their own fire without any readable title. See the tests.
const WEIGHT_TITLE = 0.5
const WEIGHT_COVER = 0.25
const WEIGHT_COLLISIONS_MANY = 0.35
const WEIGHT_COLLISIONS_FEW = 0.15
const WEIGHT_RESCAN_ACROSS = -0.2
const WEIGHT_ARRANGER_CONFLICT = 0.25
const WEIGHT_ARRANGER_AGREE = -0.1
const WEIGHT_FOOTER_BOTH = 0.2
const WEIGHT_FOOTER_ONE = 0.1
const WEIGHT_FOOTER_SHARED = -0.1
const WEIGHT_RESTART = 0.1

/** Slots shared across a cut, as a fraction of the smaller side's slots, from
 *  which the collision evidence is "many". */
const MANY_COLLISIONS_RATIO = 0.5
const MANY_COLLISIONS_COUNT = 3

/** Group sort-order drop (e.g. tuba 12 to flute 2) that reads as score order
 *  starting over. */
const RESTART_MIN_DROP = 3

const TITLE_PAGE_WEIGHT = 3
const PART_PAGE_WEIGHT = 1

type Page = PieceClusterPageInput

function parseHash(hex: string | undefined): bigint | null {
  if (!hex) return null
  try {
    return BigInt(`0x${hex}`)
  } catch {
    return null
  }
}

function isTitlePage(page: Page): boolean {
  return page.pageType === "cover" || page.pageType === "overview" || page.pageType === "score"
}

/** The page's usable title without its bare numbers. A catalogue number, a
 *  page number or a rehearsal number printed next to the title ("239 SNOW
 *  WHITE FANTASY 1 13", "56 Gently") must not make it a different title. */
function pageTitle(page: Page): string | null {
  if (!usableTitle(page.title)) return null
  const words = normalizeTitle(page.title).split(" ").filter((w) => !/^\d+$/.test(w))
  return usableTitle(words.join(" "))
}

/** Whether the page prints a part header: a title or a credit. Page 2 of a
 *  voice prints neither, and the page number is rarely read. */
function hasHeader(page: Page): boolean {
  return pageTitle(page) !== null || page.arrangers.length > 0
}

/** Each normalized title among the pages with its weight: title pages count
 *  more than part pages. */
function titleWeights(pages: Page[]): Map<string, number> {
  const weights = new Map<string, number>()
  for (const page of pages) {
    const title = pageTitle(page)
    if (!title) continue
    const weight = isTitlePage(page) ? TITLE_PAGE_WEIGHT : PART_PAGE_WEIGHT
    weights.set(title, (weights.get(title) ?? 0) + weight)
  }
  return weights
}

/** The highest-weight title that at least two pages support. */
function corroboratedTitle(pages: Page[]): string | null {
  const weights = titleWeights(pages)
  const reads = pages.flatMap((page) => pageTitle(page) ?? [])
  let best: string | null = null
  let bestWeight = 0
  for (const [title, weight] of weights) {
    if (reads.filter((read) => titlesMatch(title, read)).length < 2) continue
    if (weight > bestWeight) {
      best = title
      bestWeight = weight
    }
  }
  return best
}

function toSentenceCase(text: string): string {
  const lower = text.toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

/** The heaviest title in the spelling most pages print it in. */
function titleGuess(pages: Page[]): string {
  const heaviest = corroboratedTitle(pages)
  if (!heaviest) return ""
  const spellings = new Map<string, number>()
  for (const page of pages) {
    if (pageTitle(page) !== heaviest) continue
    const raw = page.title.trim()
    spellings.set(raw, (spellings.get(raw) ?? 0) + 1)
  }
  let best = ""
  let bestCount = 0
  for (const [raw, count] of spellings) {
    if (count > bestCount) {
      best = raw
      bestCount = count
    }
  }
  return best === best.toUpperCase() ? toSentenceCase(best) : best
}

function uniqueArrangers(pages: Page[]): string[] {
  return normalizeNames(pages.flatMap((p) => p.arrangers))
}

function groupRank(page: Page): number | null {
  if (!page.slot || !page.group) return null
  return getInstrumentGroupDefinition(page.group).sortOrder
}

/** Score-order drop across position `cut` (between pages[cut - 1] and
 *  pages[cut]): the last voice before it against the first voice from it. */
function rankDrop(pages: Page[], cut: number): number {
  let before: number | null = null
  for (let i = cut - 1; i >= 0 && before === null; i--) before = groupRank(pages[i])
  let after: number | null = null
  for (let i = cut; i < pages.length && after === null; i++) after = groupRank(pages[i])
  if (before === null || after === null) return 0
  return before - after
}

type Physical = "same" | "different" | "unknown"

/** Whether two pages of one voice slot are the same physical sheet (a
 *  rescan), different sheets of the same page (a second copy of the part,
 *  so a second piece), or impossible to tell. */
function compareSheets(a: Page, b: Page, dhashThreshold: number): Physical {
  // Different page numbers are two pages of one part, not two copies of it.
  // A printer session that scans page 1 of every part, then page 2 of every
  // part, puts them far apart.
  if ((a.pageIndex ?? 1) !== (b.pageIndex ?? 1)) return "unknown"
  const ha = parseHash(a.imageHash)
  const hb = parseHash(b.imageHash)
  const textual = a.ocrText.trim().length >= MIN_TEXT_LEN && b.ocrText.trim().length >= MIN_TEXT_LEN
  if (ha !== null && hb !== null) {
    if (hammingDistance(ha, hb) <= dhashThreshold) return "same"
  } else if (!textual) {
    return "unknown"
  } else if (textSimilarity(a.ocrText, b.ocrText) >= DISTINCT_TEXT_SIMILARITY) {
    return "same"
  }
  // Not the same image. Two sheets of one voice, unless one of them is the
  // other's second page: page numbers are rarely read, so without them a
  // page printing no header cannot be told from page 2 of the same part.
  if (a.pageIndex === undefined && b.pageIndex === undefined && (!hasHeader(a) || !hasHeader(b))) {
    return "unknown"
  }
  return "different"
}

/**
 * The pages with each score page's title dropped unless a page that is not a
 * score reads the same title. Page 1 of a full score prints the title, but
 * every other score page holds only staves, and the "title" the parser reads
 * there is notation ("o mip", "20 mf", "Pice.") that differs page by page.
 * Left in, it starts a new title run on every score page, and two runs with
 * different "titles" score as two pieces. Seen 2026-11-17 on Sòlas ané and
 * Mambo: their scores were offered as pieces of their own. A score of a
 * second piece still counts through its first page, whose title the second
 * piece's parts print too. A set of scores alone, with no part, cover or
 * list, keeps no score title at all; a title change alone never cuts anyway.
 * Batch grouping meets the same noise with its own rule
 * (`withoutScoreTitlePages` in group-pages.ts: an inner score page is no
 * title page); this stage needs the titles gone, since any two different
 * titles across a cut are evidence here.
 */
function withConfirmedScoreTitles(pages: Page[]): Page[] {
  const elsewhere = [
    ...new Set(
      pages.flatMap((page) => {
        if (page.pageType === "score") return []
        const title = pageTitle(page)
        return title ? [title] : []
      }),
    ),
  ]
  return pages.map((page) => {
    if (page.pageType !== "score") return page
    const title = pageTitle(page)
    if (!title || elsewhere.some((other) => titlesMatch(title, other))) return page
    return { ...page, title: "" }
  })
}

/** The lines that recur on a side's pages (a publisher or copyright footer),
 *  without the lines naming either side's title: the title is scored on its
 *  own. */
function footerLines(side: Page[], titles: Array<string | null>): Set<string> {
  const footerText = side.map((page) => page.ocrText.split(/\r?\n/)
    .filter((line) => /©|\bcopyright\b|\brights reserved\b|\bpublished by\b/i.test(line))
    .join("\n"))
  const lines = detectBoilerplateLines(footerText)
  return new Set([...lines].filter((line) => !titles.some((t) => t && line.includes(t))))
}

/** Which of a side's footer lines are rare on the other side. A copyright
 *  line is per piece, so a footer of one's own separates pieces well. */
function ownFooterLines(footers: Set<string>, other: Page[]): Set<string> {
  if (footers.size === 0) return new Set()
  const otherCounts = new Map<string, number>()
  for (const page of other) {
    const seen = new Set<string>()
    for (const raw of page.ocrText.split(/\r?\n/)) {
      const line = normalizeOcrText(raw)
      if (footers.has(line)) seen.add(line)
    }
    for (const line of seen) otherCounts.set(line, (otherCounts.get(line) ?? 0) + 1)
  }
  const maxOther = Math.max(1, Math.floor(other.length * 0.25))
  return new Set([...footers].filter((line) => (otherCounts.get(line) ?? 0) <= maxOther))
}

function scoreBoundary(left: Page[], right: Page[], dhashThreshold: number): PieceBoundaryEvidence {
  const evidence: PieceBoundaryEvidence = {
    title: 0,
    cover: 0,
    collisions: 0,
    arrangers: 0,
    footer: 0,
    restart: 0,
    score: 0,
  }

  // The same title on both sides is one piece, whatever else the sides
  // look like: a set with rescans, or a suite whose voices recur. Any title
  // read on both sides counts, not only each side's heaviest: on real scans
  // a tempo marking or a stray word ("56 Gently", "sim.") often out-votes
  // the real title on one side.
  const leftTitles = [...titleWeights(left).keys()]
  const rightTitles = [...titleWeights(right).keys()]
  if (leftTitles.some((l) => rightTitles.some((r) => titlesMatch(l, r)))) return evidence
  const leftTitle = corroboratedTitle(left)
  const rightTitle = corroboratedTitle(right)
  if (leftTitle && rightTitle) evidence.title = WEIGHT_TITLE

  const first = right[0]
  const coverTitle = first.pageType === "cover" ? pageTitle(first) : null
  if (coverTitle && (first.arrangers.length > 0 || (rightTitle && titlesMatch(coverTitle, rightTitle)))) {
    evidence.cover = WEIGHT_COVER
  }

  // Voice slots on both sides of the cut: a second "1st Trumpet" that is
  // not a rescan of the first is the second piece's part.
  const leftBySlot = new Map<string, Page[]>()
  for (const page of left) {
    if (!page.slot) continue
    leftBySlot.set(page.slot, [...(leftBySlot.get(page.slot) ?? []), page])
  }
  const rightSlots = new Set(right.flatMap((p) => (p.slot ? [p.slot] : [])))
  let collided = 0
  let rescans = 0
  for (const slot of rightSlots) {
    const leftPages = leftBySlot.get(slot)
    if (!leftPages) continue
    const verdicts = right
      .filter((p) => p.slot === slot)
      .flatMap((r) => leftPages.map((l) => compareSheets(l, r, dhashThreshold)))
    if (verdicts.includes("same")) rescans++
    else if (verdicts.includes("different")) collided++
  }
  const smallerSide = Math.min(leftBySlot.size, rightSlots.size)
  if (collided > 0) {
    const many = collided >= MANY_COLLISIONS_COUNT || collided / Math.max(1, smallerSide) >= MANY_COLLISIONS_RATIO
    evidence.collisions = many ? WEIGHT_COLLISIONS_MANY : WEIGHT_COLLISIONS_FEW
  }
  if (rescans > 0) evidence.collisions += WEIGHT_RESCAN_ACROSS

  const leftArrangers = uniqueArrangers(left)
  const rightArrangers = uniqueArrangers(right)
  if (arrangersConflict(leftArrangers, rightArrangers)) evidence.arrangers = WEIGHT_ARRANGER_CONFLICT
  else if (arrangersAgree(leftArrangers, rightArrangers)) evidence.arrangers = WEIGHT_ARRANGER_AGREE

  const titles = [leftTitle, rightTitle]
  const leftFooters = footerLines(left, titles)
  const rightFooters = footerLines(right, titles)
  const leftOwn = ownFooterLines(leftFooters, right)
  const rightOwn = ownFooterLines(rightFooters, left)
  if (leftOwn.size > 0 && rightOwn.size > 0) evidence.footer = WEIGHT_FOOTER_BOTH
  else if (leftOwn.size > 0 || rightOwn.size > 0) evidence.footer = WEIGHT_FOOTER_ONE
  else if (leftFooters.size > 0 || rightFooters.size > 0) evidence.footer = WEIGHT_FOOTER_SHARED

  if (rankDrop([...left, ...right], left.length) >= RESTART_MIN_DROP) evidence.restart = WEIGHT_RESTART

  const sum =
    evidence.title +
    evidence.cover +
    evidence.collisions +
    evidence.arrangers +
    evidence.footer +
    evidence.restart
  evidence.score = Math.max(0, Math.min(1, sum))
  return evidence
}

/**
 * Positions (indexes into `pages`) where a piece may start. From the title
 * runs grouping uses (`splitSegments`), from cover pages carrying a title or
 * credits, and from voice slots that recur on a different sheet: the second
 * piece starts somewhere between the two, at the point where score order
 * starts over if there is one, else right before the second sheet.
 */
function candidateCuts(pages: Page[], dhashThreshold: number): number[] {
  const cuts = new Set<number>()

  const segments = splitSegments({
    id: "set",
    pages: pages.map((p) => ({ id: p.fileId, title: p.title, pageType: p.pageType, arrangers: p.arrangers })),
  })
  let offset = 0
  for (const segment of segments) {
    if (offset > 0) cuts.add(offset)
    offset += segment.length
  }

  pages.forEach((page, i) => {
    if (i !== 0 && page.pageType === "cover" && hasHeader(page)) cuts.add(i)
  })

  const bySlot = new Map<string, number[]>()
  pages.forEach((page, i) => {
    if (!page.slot) return
    bySlot.set(page.slot, [...(bySlot.get(page.slot) ?? []), i])
  })
  for (const indexes of bySlot.values()) {
    for (let a = 0; a < indexes.length; a++) {
      for (let b = a + 1; b < indexes.length; b++) {
        const i = indexes[a]
        const j = indexes[b]
        if (compareSheets(pages[i], pages[j], dhashThreshold) !== "different") continue
        let best = j
        let bestDrop = 0
        for (let p = i + 1; p <= j; p++) {
          const drop = rankDrop(pages, p)
          if (drop > bestDrop) {
            best = p
            bestDrop = drop
          }
        }
        cuts.add(best)
      }
    }
  }

  return [...cuts].filter((c) => c > 0 && c < pages.length).sort((a, b) => a - b)
}

function splitAt(pages: Page[], cuts: number[]): Page[][] {
  const runs: Page[][] = []
  let start = 0
  for (const cut of [...cuts, pages.length]) {
    if (cut > start) runs.push(pages.slice(start, cut))
    start = cut
  }
  return runs
}

/**
 * Cluster the pages of an analyzed note set into pieces. Returns no pieces
 * unless two or more pieces of at least `minPagesPerPiece` pages each are
 * separated by boundaries scoring at least `confidenceThreshold`.
 */
export function executePieceClusterStage(
  input: PieceClusterStageInput,
  options: PieceClusterOptions = {},
): PieceClusterStageOutput {
  const minPages = options.minPagesPerPiece ?? DEFAULT_MIN_PAGES
  const threshold = options.confidenceThreshold ?? DEFAULT_THRESHOLD
  const dhashThreshold = options.dhashThreshold ?? DEFAULT_DHASH_THRESHOLD
  const none: PieceClusterStageOutput = { pieces: [], boundaries: [] }

  const pages = withConfirmedScoreTitles(
    input.pages
      .map((page) => ({ ...page, arrangers: cleanOcrCreditNames(page.arrangers) }))
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0)),
  )
  if (pages.length < 2 * minPages) return none

  let runs = splitAt(pages, candidateCuts(pages, dhashThreshold))
  if (runs.length < 2) return none

  // Score every boundary, then merge away the weak ones and the runs too
  // short to be a piece, re-scoring as the neighbours grow, until what is
  // left stands on its own.
  const scores = () => runs.slice(1).map((run, i) => scoreBoundary(runs[i], run, dhashThreshold).score)
  const merge = (boundary: number) => {
    runs = [
      ...runs.slice(0, boundary),
      [...runs[boundary], ...runs[boundary + 1]],
      ...runs.slice(boundary + 2),
    ]
  }
  for (;;) {
    if (runs.length < 2) return none
    const boundaryScores = scores()
    const short = runs.findIndex((run) => run.length < minPages)
    if (short >= 0) {
      // A short run joins the neighbour it is least separated from. When
      // nothing tells them apart (pages carrying no text at all), it joins
      // the run after it: a cover whose art OCR could not read comes before
      // its piece's parts.
      const leftScore = short > 0 ? boundaryScores[short - 1] : Number.POSITIVE_INFINITY
      const rightScore = short < runs.length - 1 ? boundaryScores[short] : Number.POSITIVE_INFINITY
      merge(leftScore < rightScore ? short - 1 : short)
      continue
    }
    let weakest = 0
    for (let i = 1; i < boundaryScores.length; i++) {
      if (boundaryScores[i] < boundaryScores[weakest]) weakest = i
    }
    if (boundaryScores[weakest] < threshold) {
      merge(weakest)
      continue
    }
    break
  }

  const boundaries: PieceBoundary[] = runs.slice(1).map((run, i) => ({
    afterFileId: runs[i][runs[i].length - 1].fileId,
    evidence: scoreBoundary(runs[i], run, dhashThreshold),
  }))
  const pieces: PieceCluster[] = runs.map((run, i) => {
    const adjacent = [boundaries[i - 1]?.evidence.score, boundaries[i]?.evidence.score].filter(
      (s): s is number => s !== undefined,
    )
    return {
      fileIds: run.map((p) => p.fileId),
      titleGuess: titleGuess(run),
      confidence: Math.min(...adjacent),
    }
  })
  return { pieces, boundaries }
}
