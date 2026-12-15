/**
 * The order of a voice's pages (docs/spec/note-set-status.md, *Page order
 * within a voice*). One rule for every place that lists the pages of a part:
 * the voice table, "Ukategorisert" and the page viewer's strip.
 *
 * Each page carries its own evidence, read at analysis and stored on
 * `files.clean_analysis.pageOrder`. Strongest first:
 *
 * 1. a person dragged the pages into order: scan order as they left it;
 * 2. the printed page number (label, running footer, lone margin number);
 *    a page with none counts as page 1;
 * 3. song numbers, in a song book only (`isSongBookVoice`);
 * 4. the first page: it prints the credits or a copyright line;
 * 5. bar numbers in the music, which rise from page to page;
 * 6. the lowest rehearsal letter;
 * 7. scan order.
 *
 * The rules take the whole voice, never two pages at a time: compared pair
 * by pair, a rule that only some pages answer (a bar number) goes in a
 * circle, and the order then depends on the order the pages came in.
 *
 * Pure, no imports beyond types: server and client both use it.
 */
import type { PageEntry } from "@/app/_components/types"

/** `files.clean_analysis.pageOrder`. */
export interface PageOrderHints {
  /** The printed page number. */
  page?: number
  /** The song numbers of a song book's headings ("5. Stille Nacht"), lowest
   *  first (`songNumbers` in the parser). */
  songs?: number[]
  /** The page prints the credits or a copyright line: a part's first page. */
  first?: boolean
  /** Rises from page to page of one part (`barNumberHint` in the parser). */
  bar?: number
  /** A person dragged this page into place: nothing read from the page may
   *  move it. */
  manual?: boolean
}

type OrderedPage = Pick<PageEntry, "id" | "sortOrder" | "assignedInstrument" | "analysis">

function hintsOf(p: OrderedPage): PageOrderHints {
  return p.analysis?.pageOrder ?? {}
}

/** The page within the part: the voice's own page number first (it also
 *  keeps two scans apart), else the printed number in the hints. No number
 *  counts as page 1: a first page rarely prints one. */
export function pageNumberOf(p: OrderedPage): number {
  return p.assignedInstrument?.pageIndex ?? hintsOf(p).page ?? 1
}

/** The lowest song number the page reads, or undefined. */
export function lowestSongOf(p: OrderedPage): number | undefined {
  const songs = hintsOf(p).songs
  return songs && songs.length > 0 ? Math.min(...songs) : undefined
}

/** How many pages of a voice must start with different song numbers before
 *  the numbers order it. Two pages could be an ordinary part with a cue line
 *  read as a heading (the owner, 2026-12-15). */
const SONG_BOOK_PAGES = 3

/** Do the song numbers order this voice: do three or more of its pages start
 *  with three different song numbers? Also what makes a set a song book for
 *  the missing-songs warning. */
export function isSongBookVoice(pages: readonly OrderedPage[]): boolean {
  const starts = new Set(pages.map(lowestSongOf).filter((n) => n !== undefined))
  return starts.size >= SONG_BOOK_PAGES
}

/** Lowest rehearsal letter on the page; "" when none, which sorts before
 *  "A" (an intro page comes before the first lettered section). */
function minLetter(p: OrderedPage): string {
  const marks = p.analysis?.rehearsalMarks
  if (!marks || marks.length === 0) return ""
  let min = marks[0].letter
  for (const m of marks) if (m.letter < min) min = m.letter
  return min
}

function byScanOrder(a: OrderedPage, b: OrderedPage): number {
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id.localeCompare(b.id)
}

/** A rule every page answers, or one only some pages answer. */
type Rule<T> = { compare: (a: T, b: T) => number } | { partial: (p: T) => number | undefined }

/**
 * `pages` ordered by `rules`, strongest first. A rule every page answers
 * sorts, and the pages it leaves tied go to the weaker rules. A rule only
 * some pages answer works the other way round: the weaker rules order all the
 * pages first, then the pages that carry a value are sorted by it within the
 * places they hold, and a page without one does not move.
 */
function orderBy<T extends OrderedPage>(pages: readonly T[], rules: readonly Rule<T>[]): T[] {
  if (pages.length < 2 || rules.length === 0) return [...pages]
  const [rule, ...weaker] = rules
  if ("partial" in rule) {
    const base = orderBy(pages, weaker)
    const carriers = base.flatMap((p, at) => {
      const value = rule.partial(p)
      return value === undefined ? [] : [{ p, at, value }]
    })
    const sorted = [...carriers].sort((a, b) => a.value - b.value)
    const out = [...base]
    carriers.forEach((slot, i) => {
      out[slot.at] = sorted[i].p
    })
    return out
  }
  const sorted = [...pages].sort(rule.compare)
  const out: T[] = []
  for (let i = 0; i < sorted.length; ) {
    let end = i + 1
    while (end < sorted.length && rule.compare(sorted[i], sorted[end]) === 0) end++
    out.push(...orderBy(sorted.slice(i, end), weaker))
    i = end
  }
  return out
}

/**
 * Each page's song number for the order: its lowest, or the one of the page
 * scanned before it in the voice when it reads none (the end of a song that
 * runs over the page turn), so it stays after that page. A page before any
 * heading gets 0 and comes first.
 */
function songKeys(pages: readonly OrderedPage[]): Map<string, number> {
  const keys = new Map<string, number>()
  let last = 0
  for (const p of [...pages].sort(byScanOrder)) {
    last = lowestSongOf(p) ?? last
    keys.set(p.id, last)
  }
  return keys
}

/**
 * A copy of `pages`, the pages of one voice, in part order. When a person
 * dragged any of them, all of them follow scan order: "a dragged page beats
 * the hints" decided pair by pair is no order at all (A before B by drag, B
 * before C by bar number, C before A by drag).
 */
export function sortPagesInPart<T extends OrderedPage>(pages: readonly T[]): T[] {
  if (pages.some((p) => hintsOf(p).manual)) return [...pages].sort(byScanOrder)
  const songKey = isSongBookVoice(pages) ? songKeys(pages) : undefined
  const bySong: Rule<T>[] = songKey
    ? [{ compare: (a, b) => (songKey.get(a.id) ?? 0) - (songKey.get(b.id) ?? 0) }]
    : []
  return orderBy(pages, [
    { compare: (a, b) => pageNumberOf(a) - pageNumberOf(b) },
    ...bySong,
    { compare: (a, b) => Number(hintsOf(b).first === true) - Number(hintsOf(a).first === true) },
    { partial: (p) => hintsOf(p).bar },
    { compare: (a, b) => (minLetter(a) === minLetter(b) ? 0 : minLetter(a) < minLetter(b) ? -1 : 1) },
    { compare: byScanOrder },
  ])
}

/** Does a page's stored `clean_analysis` say it is a part's first page
 *  (`pageOrder.first`: it prints the credits or a copyright line)? Voice
 *  dedupe reads it to tell an unnumbered page 1 from a scan whose printed
 *  page number OCR missed. */
export function isFirstPage(cleanAnalysis: unknown): boolean {
  if (typeof cleanAnalysis !== "object" || cleanAnalysis === null) return false
  const pageOrder: unknown = (cleanAnalysis as { pageOrder?: unknown }).pageOrder
  if (typeof pageOrder !== "object" || pageOrder === null) return false
  return (pageOrder as PageOrderHints).first === true
}
