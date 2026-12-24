/**
 * Which pages enter the dedupe stage, and in which order (docs/spec.md,
 * *Dedupe*). The stage marks "later in the list = duplicate of earlier", so
 * the order decides which copy of a page the set uses.
 *
 * Pure, so the rules are tested without a database, and the diagnose replay
 * (apps/web/scripts/replay-dedupe.mts) runs the same code as the pipeline.
 */
import { CLIPPED_MARGIN, edgeLines, lettersGained, preferCleanCopies, preferWholeCopies, type DedupeFileInput, type DuplicateLink, type OcrLine, type PageBox, type PreferWholeResult } from "@notegruva/core/pipeline"
import { parsePageFile } from "@notegruva/core/pipeline/stages/parse-stage"
import { parse, type Clef, type TurnedLine } from "@notegruva/parser"

/** What dedupe reads from a page's extract result. */
export interface DedupeExtract {
  /** The spatially filtered OCR text: the header lines, not the music. */
  ocrText?: string
  imageHash?: string
  softStaffLines?: boolean
  /** Everything OCR read on the page, top to bottom, with where it sits
   *  (page pixels; a line from before positions were stored has none). */
  rawLines?: ReadonlyArray<OcrLineRead>
  /** The spatially filtered lines behind `ocrText`. */
  lines?: ReadonlyArray<OcrLineRead>
  pageHeight?: number
  detectedClef?: Clef
  turnedLines?: TurnedLine[]
}

/** An OCR line as stored: the text always, the position when it was read. */
export interface OcrLineRead {
  text: string
  height?: number
  centerY?: number
  centerX?: number
}

/** A page of the set, as far as dedupe's order needs it. */
export interface DedupePage {
  id: string
  /**
   * A link the reset before this run kept: the copy was already a version of
   * a page when a person marked that page (clearAutomaticValues in
   * set-draft.ts). It sits the stage out and stays that page's version;
   * on its own it could come back as a page, or take the page's place.
   */
  duplicateOfId: string | null
  /** A member ignored the page (not a blank page the pipeline ignored). */
  ignoredByHand: boolean
  /** When a member approved this version, or null. */
  approvedAtMs: number | null
  /** When a member picked this version with "Bruk denne", or null/absent. */
  pickedAtMs?: number | null
  /** The scanner cut the page off (`files.scan_cut`). */
  cut: boolean
  /** Pencil stroke pixels on the scan (`files.pencil_marks`), or null/absent
   *  when it was not measured. */
  pencil?: number | null
  /**
   * A person gave this copy its voice or its category (source `manual`). Not
   * a page taken off its voice: which copy of that page the set uses is
   * settled by time, after the stage (lib/later-scan.ts).
   */
  placedByHand: boolean
  /** The page's place in the set (`files.sort_order`): scan order. */
  sortOrder: number
  /**
   * The category a person set on the page by hand (source `manual`), or
   * undefined when the pipeline set it. A person's "Merk som partitur" makes
   * a page a score page for the box comparison, and taking a page out of the
   * score makes it none, whatever the parser reads.
   */
  categoryByHand?: "overview" | "instrument" | "cover" | "score" | null
}

/**
 * Whether the extract result gives the stage anything to compare: header
 * text, or the image hash alone.
 *
 * A part page often has no header text at all after the spatial filter (its
 * label sits in the left margin and survives only in `rawLines`), and until
 * 2026-11-12 such a page sat the stage out. Two scans of it were then never
 * compared here, however alike. Voice dedupe pairs them later when both read
 * the same voice, but not when the label is cut off or a person took the
 * page off its voice: the same page then showed twice under "Ukategorisert",
 * and a page taken off its voice was never replaced by its new scan (set
 * `rgvFSS4Ao0BPPYCjjuIaz`). Two pages with no text are paired only when their
 * images are near-identical (`EMPTY_STRIPPED_DHASH_MAX` in the stage).
 */
export function entersDedupe(extract: DedupeExtract | undefined): extract is DedupeExtract {
  return Boolean(extract?.ocrText || extract?.imageHash)
}

/** A stored line with a height and a vertical place, as the parser needs it. */
function placed(line: OcrLineRead): line is OcrLineRead & { height: number; centerY: number } {
  return line.height !== undefined && line.centerY !== undefined
}

/** The page's OCR boxes that carry a place, or undefined when none does. */
function positionedBoxes(extract: DedupeExtract): PageBox[] | undefined {
  const boxes = (extract.rawLines ?? []).flatMap((l): PageBox[] =>
    l.centerX !== undefined && l.centerY !== undefined && l.height !== undefined
      ? [{ text: l.text, centerX: l.centerX, centerY: l.centerY, height: l.height }]
      : [],
  )
  return boxes.length > 0 ? boxes : undefined
}

/**
 * The page's OCR boxes when the parser reads it as a page of the full score,
 * else undefined. The dedupe stage compares two score pages by where their
 * boxes sit (docs/spec.md, *Dedupe*, two scans of a score page). The page is
 * parsed the way the analysis parses it (`parsePageFile`), so a page counts
 * as a score here exactly when the analysis files it as one. A page read
 * before line positions were stored is no score here: without them the
 * parser cannot see staff labels, and there is nothing to place.
 */
export function scorePageBoxes(fileId: string, extract: DedupeExtract): PageBox[] | undefined {
  const raw = extract.rawLines ?? []
  const boxes = positionedBoxes(extract)
  if (!boxes) return undefined
  const asOcrLines = (lines: ReadonlyArray<OcrLineRead>): OcrLine[] =>
    lines.filter(placed).map((l) => ({ text: l.text, height: l.height, centerY: l.centerY, centerX: l.centerX }))
  const { pageType } = parsePageFile({
    fileId,
    ocrText: extract.ocrText ?? "",
    lines: asOcrLines(extract.lines ?? []),
    rawLines: asOcrLines(raw),
    pageHeight: extract.pageHeight ?? 0,
    detectedClef: extract.detectedClef,
    turnedLines: extract.turnedLines,
  })
  return pageType === "score" ? boxes : undefined
}

/**
 * The stage's input: every page that can be compared, best copy first.
 * `pages` are the set's done pages without the blank ones the pipeline
 * ignores.
 */
export function buildDedupeInputs(
  pages: ReadonlyArray<DedupePage>,
  extractOf: (fileId: string) => DedupeExtract | undefined,
): DedupeFileInput[] {
  const soft = new Set<string>()
  const inputs: DedupeFileInput[] = []
  for (const page of pages) {
    if (page.duplicateOfId != null) continue
    const extract = extractOf(page.id)
    if (!entersDedupe(extract)) continue
    if (extract.softStaffLines) soft.add(page.id)
    const ocrText = extract.ocrText ?? ""
    // Match instruments against the full parse, sourcing labels from the
    // unfiltered rawLines. The spatially filtered ocrText is near-empty on
    // notation-heavy part pages, so matching it alone leaves most pages
    // without an instrument and the dedupe stage's distinct-instrument guard
    // goes inert, letting transposed copies of one flex part (e.g. "Part 7a
    // in Bb" vs "in Eb") collapse as false duplicates. The parse also carries
    // the transposition key (incl. the "Part N in <key>" marker), so two
    // different transpositions of the same voice stay distinct in the guard.
    const rawText = extract.rawLines?.map((l) => l.text).join("\n") ?? ""
    const instrumentSource = rawText ? { text: rawText } : undefined
    const { instruments: entries } = parse(ocrText, undefined, undefined, instrumentSource)
    const scoreBoxes =
      page.categoryByHand === undefined
        ? scorePageBoxes(page.id, extract)
        : page.categoryByHand === "score"
          ? positionedBoxes(extract)
          : undefined
    inputs.push({
      fileId: page.id,
      ocrText,
      imageHash: extract.imageHash,
      instruments: entries.length > 0 ? entries : undefined,
      ...(extract.rawLines ? { rawLines: extract.rawLines.map((l) => l.text) } : {}),
      ...(scoreBoxes ? { scoreBoxes } : {}),
    })
  }

  // PDF pages are processed concurrently at upload, so the file rows come
  // back in essentially random order, and when the same page was scanned
  // twice, that random order can leave the worse-OCR'd copy as canonical
  // (e.g. a scan where the left edge clipped the instrument label down to
  // "oes" instead of "Oboes"). analyze then can't classify the canonical, and
  // the user sees an unrecognised page. Sort so that copies whose OCR
  // successfully parsed an instrument label come first within each duplicate
  // group.
  //
  // A page a person marked ("Trenger ny skann", or off its voice) is not
  // sorted here: which copy of it the set uses is settled by time after the
  // stage has run (settleMarkedPages in lib/later-scan.ts).
  //
  // A page a member ignored goes last of all, so it can never be canonical
  // over a page that counts: it stays one of the versions of its page, and
  // the set keeps using another (lib/page-review.ts, keepPageInSet).
  //
  // A version a member approved (lib/page-verdict.ts) goes first of all, the
  // latest approval first: the member chose that scan for the page, and a
  // re-run must not hand the page to a scan nobody looked at. A version a
  // member picked ("Bruk denne") and did not approve comes right after, the
  // latest pick first, for the same reason.
  const byId = new Map(pages.map((p) => [p.id, p]))
  const tier = (id: string) => (byId.get(id)?.ignoredByHand ? 1 : byId.get(id)?.approvedAtMs != null ? -1 : 0)
  const approvedAt = (id: string) => byId.get(id)?.approvedAtMs ?? 0
  const pickedAt = (id: string) => byId.get(id)?.pickedAtMs ?? 0
  // After the parsed-instrument key, a page the scanner cut off (docs/spec.md,
  // *Scan check*) goes after a copy it did not cut: the cut one lacks what
  // the other shows. Not before that key: a cut copy that kept its header
  // still beats a whole copy whose label OCR missed, or the set would show
  // a page analyze cannot place.
  const cut = (id: string) => (byId.get(id)?.cut ? 1 : 0)
  // Between copies that are otherwise equal, the one a person placed stays in
  // use, so what they set stays on the page the set shows. It matters for
  // two scans that both show today, as two pages: a person may have placed
  // either, and the id order below knows nothing about that.
  const placed = (id: string) => (byId.get(id)?.placedByHand ? 0 : 1)
  // Last, the earliest scan stays in use: the rule voice dedupe has for its
  // primary (voice-dedupe-stage.ts), so both passes pick the same copy and a
  // file uploaded a second time does not take pages over from the first. The
  // id only makes the order the same on every run.
  const scanOrder = (id: string) => byId.get(id)?.sortOrder ?? 0
  return inputs.sort((a, b) => {
    const aTier = tier(a.fileId)
    const bTier = tier(b.fileId)
    if (aTier !== bTier) return aTier - bTier
    const byApproval = approvedAt(b.fileId) - approvedAt(a.fileId)
    if (byApproval !== 0) return byApproval
    const byPick = pickedAt(b.fileId) - pickedAt(a.fileId)
    if (byPick !== 0) return byPick
    const aHas = a.instruments && a.instruments.length > 0 ? 0 : 1
    const bHas = b.instruments && b.instruments.length > 0 ? 0 : 1
    if (aHas !== bHas) return aHas - bHas
    const aCut = cut(a.fileId)
    const bCut = cut(b.fileId)
    if (aCut !== bCut) return aCut - bCut
    const byPlacing = placed(a.fileId) - placed(b.fileId)
    if (byPlacing !== 0) return byPlacing
    // Do not change whether two pages match. Prefer a readable primary.
    if (soft.has(a.fileId) !== soft.has(b.fileId)) return soft.has(a.fileId) ? 1 : -1
    const byScanOrder = scanOrder(a.fileId) - scanOrder(b.fileId)
    if (byScanOrder !== 0) return byScanOrder
    return a.fileId.localeCompare(b.fileId)
  })
}

/**
 * What ranks a copy before the clipped-text key (docs/spec.md, *Dedupe*:
 * **Clipped copies lose canonical**), as `buildDedupeInputs` sorts: ignored by
 * hand, approved, picked, an instrument read, cut by the scanner. A clipped copy may
 * only be replaced by one with the same key, so a member's pick, a readable
 * label and a whole scan still decide first.
 */
export function rankBeforeClipped(page: DedupePage, input: DedupeFileInput | undefined): string {
  const tier = page.ignoredByHand ? 1 : page.approvedAtMs != null ? -1 : 0
  const read = input?.instruments && input.instruments.length > 0 ? 1 : 0
  return `${tier}|${page.approvedAtMs ?? ""}|${page.pickedAtMs ?? ""}|${read}|${page.cut ? 1 : 0}`
}

/**
 * Put the least clipped copy of each page in use after the dedupe stage ran
 * (`preferWholeCopies` in core): a photocopy cut before scanning has no
 * `scan_cut`, but its text lacks letters. Only a copy with the same
 * `rankBeforeClipped` may take the place, and `keep` names the pages a person
 * marked, which are settled by time (`settleMarkedPages`) and left alone.
 * `replaced` maps each copy now in use to the clipped one it replaced, which
 * hands over its place.
 */
export function preferWholeStageCopies<P extends DuplicateLink>(
  duplicates: readonly P[],
  pages: ReadonlyArray<DedupePage>,
  inputs: ReadonlyArray<DedupeFileInput>,
  extractOf: (fileId: string) => DedupeExtract | undefined,
  keep: (inUse: string) => boolean,
): PreferWholeResult<P> {
  const pageById = new Map(pages.map((p) => [p.id, p]))
  const inputById = new Map(inputs.map((i) => [i.fileId, i]))
  const rankOf = (id: string) => {
    const page = pageById.get(id)
    return page ? rankBeforeClipped(page, inputById.get(id)) : undefined
  }
  return preferWholeCopies(duplicates, {
    textOf: (id) => {
      const extract = extractOf(id)
      return extract?.rawLines ? { lines: edgeLines(extract.rawLines, extract.pageHeight) } : undefined
    },
    sameRank: (inUse, candidate) => rankOf(inUse) !== undefined && rankOf(inUse) === rankOf(candidate),
    keep,
  })
}


/**
 * Put the cleanest copy of each page in use after the clipped-copy rank
 * (`preferCleanCopies` in core, docs/spec.md *Dedupe*: **Copies with pencil
 * marks lose canonical**). Only a copy with the same `rankBeforeClipped`
 * that is not clipped against the copy in use may take the place, and
 * `keep` names the pages a person marked. `replaced` maps each copy now in
 * use to the written-on one it replaced, which hands over its place.
 */
export function preferCleanStageCopies<P extends DuplicateLink>(
  duplicates: readonly P[],
  pages: ReadonlyArray<DedupePage>,
  inputs: ReadonlyArray<DedupeFileInput>,
  extractOf: (fileId: string) => DedupeExtract | undefined,
  keep: (inUse: string) => boolean,
): PreferWholeResult<P> {
  const pageById = new Map(pages.map((p) => [p.id, p]))
  const inputById = new Map(inputs.map((i) => [i.fileId, i]))
  const rankOf = (id: string) => {
    const page = pageById.get(id)
    return page ? rankBeforeClipped(page, inputById.get(id)) : undefined
  }
  const edgesOf = (id: string) => {
    const extract = extractOf(id)
    return extract?.rawLines ? edgeLines(extract.rawLines, extract.pageHeight) : undefined
  }
  return preferCleanCopies(duplicates, {
    pencilOf: (id) => pageById.get(id)?.pencil ?? undefined,
    sameRank: (inUse, candidate) => {
      if (rankOf(inUse) === undefined || rankOf(inUse) !== rankOf(candidate)) return false
      const a = edgesOf(inUse)
      const b = edgesOf(candidate)
      return !a || !b || lettersGained({ id: inUse, lines: a }, { id: candidate, lines: b }) > -CLIPPED_MARGIN
    },
    keep,
  })
}
