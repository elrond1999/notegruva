/**
 * The search box over the home page's note sets. Pure, so the server builds
 * each set's search text and the browser matches it on every keystroke.
 */

export type SearchableSet = {
  title: string | null
  composer: string[] | null
  lyricist: string[] | null
  arranger: string[] | null
  recordingArtist: string[] | null
}

/** Lower case, accents stripped, so "e" finds "é", "o" finds "ø" and "a" finds "å". */
export function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
}

/** Everything a director might type to find a set: the title and the people on it. */
export function noteSetSearchText(set: SearchableSet): string {
  const people = [set.composer, set.lyricist, set.arranger, set.recordingArtist].flatMap((v) => v ?? [])
  return normalizeSearch([set.title ?? "", ...people].join(" "))
}

/** Every word of the query must appear somewhere in the text, in any order. */
export function matchesSearch(text: string, query: string): boolean {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean)
  return words.every((w) => text.includes(w))
}
