/**
 * Gathering a song's pages by a line of text a person taps (docs/spec, *Batch
 * ingestion* → *Gathering pages by a line of text*). Which pages have the text,
 * whether the text says enough about the song, and when a move asks twice. Pure:
 * the web app loads the pages' lines and moves the pages (`lib/text-gather.ts`).
 */
import { footerFingerprints, marginFingerprints, orderFingerprint, readStoreOrderNumber, type MarginLine } from "@notegruva/parser"
import { normalizeTitle, titlesMatch, usableTitle } from "./group-pages.js"

/** A title counts this far down the page: the header, with the part's name and
 *  the credits. Below it is music. The other place is under `FOOTER_BAND`. */
export const GATHER_TOP_BAND = 0.2
/** A text found in more other songs than this asks for one more line. */
export const GATHER_MAX_SONGS = 3
/** More pages than this, or more other sets losing pages, asks twice. */
export const GATHER_CONFIRM_PAGES = 20
export const GATHER_CONFIRM_SETS = 1

/** A page's stored lines, as far as the match needs them. */
export interface GatherText {
  /** Lines in the header and the footer. */
  zone: string[]
  /** Lines anywhere that may hold a catalog number. */
  numbered: string[]
  margin: MarginLine[]
}

/** A page ready to be matched against many texts. */
export interface GatherIndex {
  /** Normalized lines with a space on each side, so a search is whole words. */
  words: string[]
  numbers: ReadonlySet<string>
}

export interface GatherPick {
  /** Catalog and order numbers in the text. When there are any they decide. */
  numbers: string[]
  words: string
  /** Says something about the song, so it can gather pages by itself. */
  strong: boolean
}

/** The catalog and order numbers a line prints, wherever it stands. */
function printedNumbers(text: string): string[] {
  // Read as a footer line: the rule for what is a number is the footer's.
  const catalog = footerFingerprints([{ text, centerY: 1 }], 1).filter((fp) => fp.startsWith("cat:"))
  const order = readStoreOrderNumber(text)
  return order ? [...catalog, orderFingerprint(order)] : catalog
}

export function indexGatherPage(text: GatherText): GatherIndex {
  const lines = [...text.zone, ...text.margin.map((l) => l.text)]
  return {
    words: lines.map((line) => ` ${normalizeTitle(line)} `),
    numbers: new Set([...lines, ...text.numbered].flatMap(printedNumbers).concat(marginFingerprints(text.margin))),
  }
}

/** A running title's page number: "Mambo - 2". Kept, page 2 of every part would
 *  be found and no other page. */
const PAGE_NUMBER_AFTER = /\s*[-–—]\s*\d{1,2}\s*$/
const PAGE_NUMBER_BEFORE = /^\s*\d{1,2}\s*[-–—]\s*(?=\p{L})/u

/** The text a tapped line gives to search for. */
export function gatherTextOf(line: string): string {
  const trimmed = line.trim()
  if (printedNumbers(trimmed).length > 0) return trimmed
  return trimmed.replace(PAGE_NUMBER_AFTER, "").replace(PAGE_NUMBER_BEFORE, "").trim() || trimmed
}

/** A picked text as it is searched for, or null when it holds no letters or digits. */
export function readGatherPick(text: string): GatherPick | null {
  const words = normalizeTitle(text)
  if (words === "") return null
  const numbers = printedNumbers(text)
  return { numbers, words, strong: numbers.length > 0 || usableTitle(text) !== null }
}

/** Whether the page has every picked text. */
export function gatherFits(page: GatherIndex, picks: GatherPick[]): boolean {
  return (
    picks.length > 0 &&
    picks.every((pick) =>
      pick.numbers.length > 0
        ? pick.numbers.some((n) => page.numbers.has(n))
        : page.words.some((line) => line.includes(` ${pick.words} `)),
    )
  )
}

/**
 * How many other songs the match reaches: the other sets with a fitting page,
 * and among unsorted pages each title at least two of them read. The song itself
 * is not one of them, nor a title that names a set already counted.
 */
export function countGatherSongs(input: {
  /** The titles of the other sets with a fitting page. */
  setTitles: Array<string | null>
  /** The title read on each fitting unsorted page. */
  unsortedTitles: string[]
  /** What the song itself is called: the picked texts and the set's title. */
  own: string[]
}): number {
  const known = [...input.own, ...input.setTitles].flatMap((t) => usableTitle(t ?? "") ?? [])
  const clusters: Array<{ title: string; pages: number }> = []
  for (const raw of input.unsortedTitles) {
    const title = usableTitle(raw)
    if (!title || known.some((k) => titlesMatch(k, title))) continue
    const cluster = clusters.find((c) => titlesMatch(c.title, title))
    if (cluster) cluster.pages++
    else clusters.push({ title, pages: 1 })
  }
  return input.setTitles.length + clusters.filter((c) => c.pages >= 2).length
}

/** `weak`: no picked text says anything about the song. `common`: found in too
 *  many other songs. Both ask for one more line. */
export type GatherVerdict = "ok" | "weak" | "common"

export function gatherVerdict(picks: GatherPick[], songs: number): GatherVerdict {
  if (!picks.some((p) => p.strong)) return "weak"
  return songs > GATHER_MAX_SONGS ? "common" : "ok"
}

/** Whether a move of this size is asked about once more. `sets`: the other note
 *  sets that lose pages. */
export function needsGatherConfirmation(move: { pages: number; sets: number }): boolean {
  return move.pages > GATHER_CONFIRM_PAGES || move.sets > GATHER_CONFIRM_SETS
}
