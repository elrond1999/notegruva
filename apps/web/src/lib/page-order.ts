/**
 * The order of a voice's pages (docs/spec.md, *Page order within a voice*).
 * One rule for every place that lists the pages of a part: the voice table,
 * "Ukategorisert" and the page viewer's strip.
 *
 * Each page carries its own evidence, read at analysis and stored on
 * `files.clean_analysis.pageOrder`. Strongest first:
 *
 * 1. a person dragged the pages into order: scan order as they left it;
 * 2. the printed page number (label, running footer, lone margin number);
 *    a page with none counts as page 1;
 * 3. the first page: it prints the credits or a copyright line;
 * 4. bar numbers in the music, which rise from page to page;
 * 5. the lowest rehearsal letter;
 * 6. scan order.
 *
 * Pure, no imports beyond types: server and client both use it.
 */
import type { PageEntry } from "@/app/_components/types"

/** `files.clean_analysis.pageOrder`. */
export interface PageOrderHints {
  /** The printed page number. */
  page?: number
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

/** Negative when `a` comes before `b` in their part. */
export function comparePagesInPart(a: OrderedPage, b: OrderedPage): number {
  const ha = hintsOf(a)
  const hb = hintsOf(b)
  if (ha.manual || hb.manual) return byScanOrder(a, b)

  const pa = pageNumberOf(a)
  const pb = pageNumberOf(b)
  if (pa !== pb) return pa - pb

  if (!!ha.first !== !!hb.first) return ha.first ? -1 : 1

  if (ha.bar !== undefined && hb.bar !== undefined && ha.bar !== hb.bar) return ha.bar - hb.bar

  const la = minLetter(a)
  const lb = minLetter(b)
  if (la !== lb) return la < lb ? -1 : 1

  return byScanOrder(a, b)
}

/**
 * A copy of `pages` in part order. When a person dragged any of them, all
 * of them follow scan order: "a dragged page beats the hints" decided pair
 * by pair is no order at all (A before B by drag, B before C by bar number,
 * C before A by drag).
 */
export function sortPagesInPart<T extends OrderedPage>(pages: readonly T[]): T[] {
  if (pages.some((p) => hintsOf(p).manual)) return [...pages].sort(byScanOrder)
  return [...pages].sort(comparePagesInPart)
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
