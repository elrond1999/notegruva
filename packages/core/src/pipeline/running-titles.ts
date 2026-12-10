import { FOOTER_BAND, type PositionedLine } from "@notegruva/parser"
import { normalizeTitle, usableTitle } from "./group-pages.js"

/**
 * Running titles: the song's name as a part prints it on every page, in a
 * small line at the top or bottom beside the page number ("Mambo - 2",
 * "A Home Alone Christmas · 4"). On a page after the first it is often the
 * only place the name stands, and the parser, which picks one title per
 * page, rarely picks it.
 *
 * Grouping reads them beside the page's title (`PageEvidence.runningTitles`)
 * and trusts them only to point at a song the batch has found by other
 * means. See docs/spec.md, *`groupPages`* → *Running titles*.
 *
 * Pure: takes OCR lines with their vertical position.
 */

/** Lines whose center sits above this fraction of the page height are the
 *  header. The footer starts at `FOOTER_BAND`. */
export const HEADER_BAND = 0.1

/** Signs a part prints between the title and the page number. */
const SEPARATOR = "[-\\u2013\\u2014·•|]"

/** "Mambo - 2", "A Home Alone Christmas · 4", "Mambo - Page 2". */
const PAGE_NUMBER_AFTER = new RegExp(`\\s*${SEPARATOR}\\s*(?:page\\s*|side\\s*)?\\d{1,2}\\s*$`, "iu")

/** "2 - Mambo": a left-hand page prints the number first. */
const PAGE_NUMBER_BEFORE = new RegExp(`^\\s*(?:page\\s*|side\\s*)?\\d{1,2}\\s*${SEPARATOR}\\s*`, "iu")

/**
 * The running titles of a page: every OCR line whose center lies in the top
 * 10% of the page or below `FOOTER_BAND` and that prints a page number at its
 * start or end, as printed with the number removed, when `usableTitle`
 * accepts what is left. A part label ("Flute - 2") and a marking in the last
 * staff ("cresc. - 3") are no title and are left out. Each title once, in
 * reading order.
 *
 * The page number is what tells a running title from the other lines at the
 * edge of a page. Lines without one were tried on 33 printer batches
 * (2026-12-10): a playing instruction over the first staff ("(stagger
 * breathing)") and an exercise's heading ("Flexibility 3") took pages out of
 * the right song, where the numbered lines made no wrong move.
 *
 * Returns nothing when the page height is unknown: a header can then not be
 * told from the music.
 */
export function runningTitles(lines: PositionedLine[], pageHeight: number): string[] {
  if (!(pageHeight > 0)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of lines) {
    const at = line.centerY / pageHeight
    if (at > HEADER_BAND && at < FOOTER_BAND) continue
    const text = line.text.trim()
    const printed = text.replace(PAGE_NUMBER_AFTER, "").replace(PAGE_NUMBER_BEFORE, "").trim()
    if (printed === text || usableTitle(printed) === null) continue
    const key = normalizeTitle(printed)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(printed)
  }
  return out
}
