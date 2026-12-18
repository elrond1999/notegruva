import type { PageType, Credits, InstrumentEntry } from "./types.js"
import { getInstrumentGroup } from "./groups.js"
import { NO_SCORE_LAYOUT, type ScoreLayout } from "./score.js"

export const SCORE_KEYWORDS = [
  "full score",
  "conductor's score",
  "conductor score",
  "conductors score",
  "partitur",
  "dirigent",
]

/** Returns true if `raw` contains any of the score/title-page keywords. */
export function hasScoreKeyword(raw: string): boolean {
  const lower = raw.toLowerCase()
  return SCORE_KEYWORDS.some((kw) => lower.includes(kw))
}

/** Minimum distinct instrument names to consider a page a score. */
const SCORE_INSTRUMENT_THRESHOLD = 3

function hasCredits(credits: Credits): boolean {
  return (
    credits.composers.length > 0 ||
    credits.lyricists.length > 0 ||
    credits.arrangers.length > 0 ||
    credits.recordingArtists.length > 0
  )
}

/**
 * Classify a parsed page into one of: instrument, overview, score, cover, or
 * null if nothing useful was detected.
 *
 * - **score** / **overview**: 3+ distinct instruments, or text contains a
 *   score keyword. Both name the arrangement's instruments; `layout` says
 *   which it is. A page of a full score has its names as staff labels (or
 *   prints "Score" as its heading) and is no instrument list, and so has a
 *   page of a flex score, whose staves are numbered parts; every other
 *   such page is an overview, the instrument list. Without a layout (no
 *   line positions) the page stays an overview, as before scores had a type.
 *   The info sheet of a flex series is an overview too, with no instruments.
 * - **instrument**: at least one instrument detected (typically 1 for a part page)
 * - **cover**: has a title or credits but no instruments
 * - **null**: nothing useful detected
 */
export function classifyPage(
  title: string,
  credits: Credits,
  instruments: InstrumentEntry[],
  raw: string,
  layout: ScoreLayout = NO_SCORE_LAYOUT,
): PageType | null {
  // The info sheet of a flex series: kept in sight as an overview. It is no
  // list of the set's parts, so `parse` drops the instruments it names.
  if (layout.seriesSheet) return "overview"

  // A page of a flex score: its staves are numbered parts, so it may name few
  // instruments or none.
  if (layout.partStaves && !layout.instrumentList) return "score"

  const distinctNames = new Set(instruments.map((i) => i.name))

  // A percussion part label is inherently a list — "Percussion I: Snare
  // Drum, Bass Drum, Finger Cymbals" names 3+ instruments on an ordinary
  // part page. When every detected name is percussion-family, the names are
  // one part's equipment, not an instrumentation overview; only a list that
  // spans beyond the percussion group counts toward the overview threshold.
  const allPercussion =
    distinctNames.size > 0 &&
    instruments.every((i) => getInstrumentGroup(i.name) === "slagverk")

  const scoreOrList =
    (distinctNames.size >= SCORE_INSTRUMENT_THRESHOLD && !allPercussion) ||
    (hasScoreKeyword(raw) && distinctNames.size >= 1)
  if (scoreOrList) {
    return !layout.instrumentList && (layout.staffLabels || layout.scoreHeading) ? "score" : "overview"
  }

  // Instrument: at least one instrument detected (typically 1 for a part page)
  if (distinctNames.size >= 1) {
    return "instrument"
  }

  // Cover: title or credits present but no instruments
  if (title || hasCredits(credits)) {
    return "cover"
  }

  return null
}
