/**
 * Two editions of one song in one note set (docs/spec/batch-ingestion.md, *Two
 * editions of one song*): the same title is printed for full band and with
 * numbered parts for a band of any size, and both were scanned together.
 *
 * The piece-cluster stage cannot tell them apart, since a title read on both
 * sides vetoes its cuts. The one sign strong enough to act on is the printed
 * part number. Header lines and the music only sort the sheets once that sign
 * is there: used alone they pointed at 14 of 87 sets that hold one edition.
 */
import { matchInstruments, readFlexPart, type PageType } from "@notegruva/parser"

export interface EditionPage {
  fileId: string
  pageType: PageType | null
  /** The page's voice: the first instrument on its label and its number. */
  voice: { instrument: string; number: number } | null
  /** 1-based page within the part. Undefined means page 1. */
  pageIndex?: number
  /** Every line read on the page; `y` is its place as a share of the height. */
  lines: ReadonlyArray<{ text: string; y: number }>
  /** The page's place in the scanned file. */
  sheet?: { sourceId: string; pageNumber: number }
}

/** What a note set says about its edition. */
export interface EditionSet {
  id: string
  /** The set this one was split from as another edition of its song. */
  editionOf?: string | null
  /** Its parts are numbered ("Part 1 in Bb"). */
  numbered?: boolean
}

/**
 * The sets that pages of a song can belong to. Where the editions of the song
 * have a set each, pages with numbered parts belong to the numbered one and
 * pages with ordinary part names to the others. `numbered` undefined: the pages
 * do not say, so every set stays.
 */
export function setsOfEdition<T extends EditionSet>(sets: readonly T[], numbered: boolean | undefined): T[] {
  if (numbered === undefined) return [...sets]
  const song = (set: T) => set.editionOf ?? set.id
  const fits = (set: T) => (set.numbered ?? false) === numbered
  return sets.filter((set) => fits(set) || !sets.some((other) => song(other) === song(set) && fits(other)))
}

/** Page ids of each edition, in the order the pages came. */
export interface Editions {
  /** The edition with numbered parts. Empty when it was split off before. */
  flex: string[]
  /** The edition with ordinary part names, and every page nothing speaks for. */
  ordinary: string[]
  /** Pages that print the header of neither: maybe a third edition. */
  third: string[]
}

export interface EditionOptions {
  /** The numbered edition has a note set of its own already, so its sign is
   *  gone: look only for a third one. */
  flexIsOut?: boolean
}

/** An edition holds at least this many voices. A flex set has a few sheets with
 *  no part number (percussion), and an ordinary set a stray "3 in C". */
const MIN_VOICES = 5
/** Instruments that must be in both editions: the same band, printed twice. */
const MIN_SHARED = 4
/** The header is the top of the page down to here. */
const HEADER_SHARE = 0.16
/** Fewer letters than this is a mark in the music, not a line of the header. */
const MIN_LETTERS = 3

/** The lines that belong to the edition's header, as printed: often a "!" or a
 *  capital is all that differs between two editions. */
function headerLines(page: EditionPage): Set<string> {
  const lines = page.lines.filter((l) => l.y < HEADER_SHARE).map((l) => l.text.replace(/\s+/g, " ").trim())
  return new Set(
    lines.filter(
      (text) =>
        text.replace(/[^\p{L}]/gu, "").length >= MIN_LETTERS &&
        // "Maestoso = 90" is the music's, and in every edition.
        !text.includes("=") &&
        readFlexPart([text]) === undefined &&
        matchInstruments([text]).entries.length === 0,
    ),
  )
}

/** The lines at least half of the pages print. */
function usualLines(pages: ReadonlyArray<ReadonlySet<string>>): Set<string> {
  const count = new Map<string, number>()
  for (const lines of pages) for (const line of lines) count.set(line, (count.get(line) ?? 0) + 1)
  return new Set([...count].filter(([, n]) => n * 2 >= pages.length).map(([line]) => line))
}

const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => [...a].filter((x) => b.has(x)).length

const voiceKey = (page: EditionPage): string | null =>
  page.voice ? `${page.voice.instrument}|${page.voice.number}` : null

/** Page 1 of its part, the page that prints the header. */
const isFirst = (page: EditionPage): boolean => (page.pageIndex ?? 1) === 1

/** The voices whose first page is among `pages`. */
function voicesOf(pages: readonly EditionPage[]): Set<string> {
  return new Set(pages.filter(isFirst).flatMap((p) => voiceKey(p) ?? []))
}

/**
 * The editions of one song the pages are of, or null for a set that holds one.
 * `pages` are the pages in use (no copies, no ignored ones).
 */
export function detectEditions(pages: readonly EditionPage[], options: EditionOptions = {}): Editions | null {
  const numbered = new Set(
    pages
      .filter((p) => readFlexPart(p.lines.map((l) => l.text), p.lines.map((l) => l.y)) !== undefined)
      .map((p) => p.fileId),
  )
  const isPart = (p: EditionPage) => p.pageType === "instrument"
  const withNumber = pages.filter((p) => isPart(p) && numbered.has(p.fileId))
  const without = pages.filter((p) => isPart(p) && !numbered.has(p.fileId))

  if (!options.flexIsOut) {
    const flexVoices = voicesOf(withNumber)
    const otherVoices = voicesOf(without)
    const found =
      flexVoices.size >= MIN_VOICES && otherVoices.size >= MIN_VOICES && overlap(flexVoices, otherVoices) >= MIN_SHARED
    if (!found) return null
  }

  const printed = new Map(pages.map((p) => [p.fileId, headerLines(p)]))
  const linesOf = (p: EditionPage) => printed.get(p.fileId) ?? new Set<string>()
  const flexLines = options.flexIsOut ? new Set<string>() : usualLines(withNumber.filter(isFirst).map(linesOf))
  const ordinaryLines = usualLines(without.filter(isFirst).map(linesOf).filter((lines) => lines.size > 0))

  type Place = keyof Editions | "unknown"
  const place = new Map<string, Place>()
  for (const page of pages) {
    if (numbered.has(page.fileId) && !options.flexIsOut) {
      place.set(page.fileId, "flex")
      continue
    }
    const flex = overlap(linesOf(page), flexLines)
    const ordinary = overlap(linesOf(page), ordinaryLines)
    place.set(page.fileId, flex > ordinary ? "flex" : ordinary > 0 ? "ordinary" : "unknown")
  }

  // Page 2 of a part prints no header, but it is on the same voice as the page
  // scanned before it.
  const bySheet = new Map(pages.flatMap((p) => (p.sheet ? [[`${p.sheet.sourceId}|${p.sheet.pageNumber}`, p] as const] : [])))
  const inScanOrder = [...pages].sort((a, b) => (a.sheet?.pageNumber ?? 0) - (b.sheet?.pageNumber ?? 0))
  for (const page of inScanOrder) {
    if (place.get(page.fileId) !== "unknown" || !page.sheet) continue
    const before = bySheet.get(`${page.sheet.sourceId}|${page.sheet.pageNumber - 1}`)
    if (before && voiceKey(page) !== null && voiceKey(before) === voiceKey(page)) {
      place.set(page.fileId, place.get(before.fileId) ?? "unknown")
    }
  }

  const at = (where: Place) => pages.filter((p) => place.get(p.fileId) === where)
  const unknown = at("unknown")
  const isThird = overlap(voicesOf(unknown.filter(isPart)), voicesOf(at("ordinary").filter(isPart))) >= MIN_SHARED
  // Its score has no part name to go by, and neither has a sheet with its name
  // cut off. A cover or an instrument list stays: nothing says whose it is.
  const third = new Set(
    isThird ? unknown.filter((p) => isPart(p) || p.pageType === "score" || p.pageType === null).map((p) => p.fileId) : [],
  )
  if (options.flexIsOut && third.size === 0) return null

  return {
    flex: at("flex").map((p) => p.fileId),
    ordinary: pages.filter((p) => place.get(p.fileId) !== "flex" && !third.has(p.fileId)).map((p) => p.fileId),
    third: [...third],
  }
}
