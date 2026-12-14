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

/**
 * Saved time is work time, so the larger units are working ones: a 7.5-hour
 * day and a 37.5-hour week (Norwegian full time). A month is a twelfth of a
 * year's 52 weeks. Calendar days would make 240 hours read as "10 dager".
 */
const DAY_HOURS = 7.5
const WEEK_HOURS = DAY_HOURS * 5
const YEAR_HOURS = WEEK_HOURS * 52
const MONTH_HOURS = YEAR_HOURS / 12

/** The working-time units, largest first, with the word for one and for more. */
const WORK_UNITS = [
  { hours: YEAR_HOURS, one: "år", many: "år" },
  { hours: MONTH_HOURS, one: "måned", many: "måneder" },
  { hours: WEEK_HOURS, one: "uke", many: "uker" },
  { hours: DAY_HOURS, one: "dag", many: "dager" },
] as const

/** "a", "a og b", "a, b og c". */
function joinNorwegian(parts: string[]): string {
  if (parts.length <= 1) return parts.join("")
  return `${parts.slice(0, -1).join(", ")} og ${parts[parts.length - 1]}`
}

/**
 * A duration: minutes under an hour, hours under a working day, and above that
 * whole working years, months, weeks and days ("1 måned, 2 uker og 3 dager").
 * Days are the finest unit there: the hours left over are dropped, so the
 * number never says more than was saved.
 */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${int(minutes)} min`
  let hours = minutes / 60
  if (hours < DAY_HOURS) return `${short(hours)} timer`
  const parts: string[] = []
  for (const unit of WORK_UNITS) {
    const n = Math.floor(hours / unit.hours)
    if (n === 0) continue
    // A no-break space keeps "4 dager" together when the overview wraps.
    parts.push(`${int(n)}\u00a0${n === 1 ? unit.one : unit.many}`)
    hours -= n * unit.hours
  }
  return joinNorwegian(parts)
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

/** How the time saved is worked out, with the hours when the value is in a larger unit. */
function savedDetail(minutes: number): string {
  const base = `Et anslag: om hver skannet side sparer ${MINUTES_PER_PAGE} minutter med sortering, navngiving og arkivering for hånd.`
  if (minutes / 60 < DAY_HOURS) return base
  return `${base} Til sammen ${int(minutes / 60)} timer, regnet i arbeidstid: dager på 7,5 timer, uker på 37,5 og år på 52 uker.`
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
        detail: savedDetail(pages * MINUTES_PER_PAGE),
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
