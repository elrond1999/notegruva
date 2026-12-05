/**
 * The voices a band usually has, for "Velg stemme" (docs/use-cases.md, UC-6):
 * the list also offers the voices the set does not have yet, so a page whose
 * voice is missing from the set (a handwritten "Klokkespill" part) gets it in
 * one click instead of typing a name.
 *
 * The voices come from the band's own library: every single instrument voice
 * that is on a page in at least `USUAL_MIN_SETS` of its sets. A band with
 * fewer than `LIBRARY_MIN_SETS` analysed sets has no usual voices yet, so it
 * is offered the parser's catalog instead (voice 1 of every instrument it
 * knows). The catalog is always there for a search, so "pauker" finds
 * timpani in a band that never had a timpani part.
 *
 * Pure: the rows come from `loadUsualVoices` (usual-voices-load.ts).
 */
import {
  getCanonicalInstrumentNames,
  getInstrumentGroup,
  isSharedPart,
} from "@notegruva/parser"

/** A voice is usual when it is on a page in this many of the band's sets. */
export const USUAL_MIN_SETS = 2
/** Below this many analysed sets the library says too little: use the catalog. */
export const LIBRARY_MIN_SETS = 5

/** One voice and how many of the band's sets have a page on it. */
export interface LibraryVoiceRow {
  name: string
  key: string
  voice: number
  clef: string | null
  sets: number
}

/** A voice the list offers beyond the set's own. */
export interface UsualVoice {
  name: string
  key: string
  voice: number
  clef?: string
  /** How many of the band's sets have it; null for a catalog voice. */
  sets: number | null
  /** Shown in the list without a search. A catalog voice in a band with a
   *  library is found only by a search. */
  listed: boolean
}

/** Sections that are not an instrument a page can be put on. */
const NO_VOICE_GROUPS = new Set(["ikke-instrument"])

function isOfferable(name: string, known: ReadonlySet<string>): boolean {
  return known.has(name) && !isSharedPart(name) && !NO_VOICE_GROUPS.has(getInstrumentGroup(name))
}

const identity = (v: { name: string; voice: number; clef?: string | null }) =>
  `${v.name}|${v.voice}|${v.clef ?? ""}`

/**
 * The band's usual voices plus the catalog, from the library's rows and how
 * many analysed sets the band has. Shared parts ("Oboe-Bells") and voices
 * made by hand are left out: they belong to one arrangement, not the band.
 * A voice read in several keys takes the key most of its sets have.
 */
export function usualVoicesFrom(rows: ReadonlyArray<LibraryVoiceRow>, librarySets: number): UsualVoice[] {
  const known = new Set(getCanonicalInstrumentNames())
  const useLibrary = librarySets >= LIBRARY_MIN_SETS

  const byIdentity = new Map<string, { row: LibraryVoiceRow; sets: number; keySets: number }>()
  for (const row of rows) {
    if (!isOfferable(row.name, known)) continue
    const id = identity(row)
    const seen = byIdentity.get(id)
    if (!seen) byIdentity.set(id, { row, sets: row.sets, keySets: row.sets })
    else {
      seen.sets += row.sets
      if (row.sets > seen.keySets) {
        seen.row = row
        seen.keySets = row.sets
      }
    }
  }

  const library: UsualVoice[] = useLibrary
    ? [...byIdentity.values()]
        .filter((v) => v.sets >= USUAL_MIN_SETS)
        .map(({ row, sets }) => ({
          name: row.name,
          key: row.key,
          voice: row.voice,
          ...(row.clef ? { clef: row.clef } : {}),
          sets,
          listed: true,
        }))
    : []

  // The catalog: voice 1 of every instrument the library does not offer, with
  // no key, as analysis files a page that prints none.
  const offered = new Set(library.map((v) => v.name))
  const catalog: UsualVoice[] = [...known]
    .filter((name) => isOfferable(name, known) && !offered.has(name))
    .map((name) => ({ name, key: "", voice: 1, sets: null, listed: !useLibrary }))

  return [...library, ...catalog]
}
