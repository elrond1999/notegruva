/**
 * Names and links of two editions of one song that have a note set each
 * (docs/spec/batch-ingestion.md, *Two editions of one song*). Pure; the split
 * itself is in lib/edition-split.ts.
 */

/** Which edition a group of a set's pages is: the one with ordinary part names,
 *  the one with numbered parts, or pages that print the header of neither. */
export const EDITIONS = ["ordinary", "flex", "third"] as const
export type Edition = (typeof EDITIONS)[number]

const FLEX_ENDING = " (flex)"

/** The title of the edition with numbered parts. */
export function flexTitle(title: string): string {
  return title.endsWith(FLEX_ENDING) ? title : `${title}${FLEX_ENDING}`
}

/** A set as far as its edition goes. */
export interface EditionLink {
  id: string
  editionOfNoteSetId: string | null
}

/** The title without the ending the split gave it, for comparing the song. */
export function songTitle(set: { title: string | null; editionOfNoteSetId: string | null }): string | null {
  if (!set.title || !set.editionOfNoteSetId || !set.title.endsWith(FLEX_ENDING)) return set.title
  return set.title.slice(0, -FLEX_ENDING.length)
}

/** The title a new analysis gives a set: the numbered edition keeps its ending. */
export function titleOfEdition(read: string, stored: { title: string | null; editionOfNoteSetId: string | null }): string {
  return read && songTitle(stored) !== stored.title ? flexTitle(read) : read
}

/** Whether two sets are editions of one song, split from the same set. */
export function areEditions(a: EditionLink, b: EditionLink): boolean {
  return (a.editionOfNoteSetId ?? a.id) === (b.editionOfNoteSetId ?? b.id)
}

/** Another edition of a set's song, for the line on the set's page. */
export interface LinkedEdition {
  id: string
  title: string | null
  /** This set's pages were split from that one, or that one's from this. */
  relation: "from" | "to"
  /** Its last analysis is over, so it can be merged. */
  settled: boolean
}
