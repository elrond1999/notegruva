/**
 * The facts the top bar rotates through beside the brand (header-stats.tsx):
 * how many note sets are published, how many pages are scanned, and what
 * that pile of paper would weigh and measure. Pure, so the server, the
 * browser and the tests agree on every number and word.
 *
 * The paper facts are for fun and say so in their detail line: they count
 * every scanned page as one A4 sheet of plain office paper. The time saved is
 * an estimate and says so too: a fixed number of minutes per scanned page.
 */

/** The two numbers everything is derived from (lib/note-set-count.ts). */
export interface HeaderStats {
  /** Note sets with status `synced`: the home page's *Publisert* group. */
  published: number
  /** Every page the org has scanned, duplicates and ignored pages included. */
  pages: number
}

export const NO_HEADER_STATS: HeaderStats = { published: 0, pages: 0 }

export type HeaderFactId = "published" | "pages" | "saved" | "weight" | "stack" | "length"

export interface HeaderFact {
  id: HeaderFactId
  /** The number, with its unit when it has one: "1 432", "7,2 kg". */
  value: string
  /** What the number is, short, shown in small capitals: "sider skannet". */
  label: string
  /** One sentence for the overview: what is counted or how it is worked out. */
  detail: string
}

/** How long one fact stays in the top bar before the next. */
export const ROTATE_MS = 10_000

/** Sorting, naming and filing one page by hand (owner, 2026-12-14). */
const MINUTES_PER_PAGE = 2

/** One A4 sheet of 80 g/m² paper weighs 4.99 g. */
const SHEET_GRAMS = 5
/** The same sheet is about a tenth of a millimetre thick. */
const SHEET_MM = 0.1
/** The long side of an A4 sheet. */
const SHEET_METRES = 0.297

const int = (n: number) => Math.round(n).toLocaleString("nb-NO")
const oneDecimal = (n: number) =>
  n.toLocaleString("nb-NO", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
/** One decimal while the number is small enough for it to matter. */
const short = (n: number) => (n < 10 ? oneDecimal(n) : int(n))

/** A duration: minutes under an hour, then hours ("277 timer"). */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${int(minutes)} min`
  const hours = minutes / 60
  return `${short(hours)} timer`
}

export function formatWeight(grams: number): string {
  if (grams < 1000) return `${int(grams)} g`
  return `${short(grams / 1000)} kg`
}

/** A height or thickness: millimetres, then centimetres, then metres. */
export function formatHeight(mm: number): string {
  if (mm < 10) return `${int(mm)} mm`
  if (mm < 1000) return `${short(mm / 10)} cm`
  return `${short(mm / 1000)} m`
}

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${int(metres)} m`
  return `${short(metres / 1000)} km`
}

/**
 * The facts worth showing, in rotation order. A fact with nothing to say is
 * left out, so a new org with no pages gets no facts and the top bar shows
 * nothing there.
 */
export function headerFacts({ published, pages }: HeaderStats): HeaderFact[] {
  const facts: HeaderFact[] = []
  if (published > 0) {
    facts.push({
      id: "published",
      value: int(published),
      label: "publisert",
      detail:
        "Notesett som er lastet opp til Styreportalen. Et sett som lastes opp nå, eller har fått nye sider etter opplastingen, telles ikke.",
    })
  }
  if (pages > 0) {
    facts.push(
      {
        id: "pages",
        value: int(pages),
        label: pages === 1 ? "side skannet" : "sider skannet",
        detail: "Alle sider som er skannet inn, også kopier og sider som er lagt til side.",
      },
      {
        id: "saved",
        value: formatDuration(pages * MINUTES_PER_PAGE),
        label: "spart",
        detail: `Et anslag: ${MINUTES_PER_PAGE} minutter per side med sortering, navngiving og arkivering for hånd.`,
      },
      {
        id: "weight",
        value: formatWeight(pages * SHEET_GRAMS),
        label: "papir",
        detail: "Vekten av alle de skannede sidene, om hver side var ett A4-ark på 5 gram.",
      },
      {
        id: "stack",
        value: formatHeight(pages * SHEET_MM),
        label: "høy bunke",
        detail: "Så høy blir bunken om alle de skannede sidene legges oppå hverandre.",
      },
      {
        id: "length",
        value: formatDistance(pages * SHEET_METRES),
        label: "på rekke",
        detail: "Så langt rekker alle de skannede sidene om de legges etter hverandre på langs.",
      },
    )
  }
  return facts
}

/** The fact after `index`, wrapping around; 0 when there is nothing to turn. */
export function nextFactIndex(index: number, count: number): number {
  if (count <= 1) return 0
  return (index + 1) % count
}

/** What a screen reader hears on the top bar's button. */
export function factAriaLabel(fact: HeaderFact): string {
  return `${fact.value} ${fact.label}. Vis alle tallene`
}
