/**
 * The music reference of a note set: two whole voices that match each other,
 * so a stray page 2 finds a page 2 to be compared with. See docs/spec,
 * *Batch ingestion* → *Matching by music*.
 *
 * Two voices, because one cannot show that it is in the right set: here each
 * vouches for the other. The voices are picked by instrument and not by how
 * many bars they hold, which is only known after reading.
 *
 * Pure: no I/O, deterministic. Measured on 2026-12-19 over the pilot library
 * (`.claude/skills/diagnose/music-reference-replay.py`).
 */
import { barScore, type MusicFeatures, type MusicPile } from "./match.js"
import { MUSIC_PLACE } from "./pass.js"

/** Voices that are tried at most: the first two, then a third. */
export const REFERENCE_VOICES = 3

/** The instruments the reader reads best and that carry the tune, best first. */
const PREFERRED = [
  "flute",
  "clarinet",
  "alto sax",
  "trumpet",
  "cornet",
  "oboe",
  "tenor sax",
  "trombone",
  "euphonium",
  "baritone",
  "horn",
  "baritone sax",
  "bassoon",
  "tuba",
]

/** The group key of percussion (`INSTRUMENT_GROUPS` in the parser). */
const PERCUSSION = "slagverk"

/** A shown page of a set that belongs to a voice. */
export interface ReferencePage {
  id: string
  /** The voice, as a key: the same for every page of it. */
  voice: string
  instrument: string
  /** The voice's number: 1 for "1st Clarinet". */
  number: number
  /** The instrument family (`InstrumentGroupKey`). */
  family: string
  /** Whether the page says by itself that it belongs to the set (`namedPages`). */
  named: boolean
}

interface Voice extends Omit<ReferencePage, "id"> {
  ids: string[]
}

const preference = (v: Voice) => {
  const at = PREFERRED.indexOf(v.instrument)
  return at === -1 ? PREFERRED.length : at
}

/**
 * The voices worth reading, best first, as the ids of their pages: not
 * percussion, with a named page, one from each instrument family, and with a
 * page count near the set's usual one (a voice of one page in a set of
 * three-page parts is cut short, one of nine holds several parts).
 */
export function referenceVoices(pages: ReferencePage[]): string[][] {
  const byKey = new Map<string, Voice>()
  for (const { id, ...page } of pages) {
    if (page.family === PERCUSSION) continue
    const voice = byKey.get(page.voice)
    if (voice === undefined) byKey.set(page.voice, { ...page, ids: [id] })
    else {
      voice.ids.push(id)
      voice.named ||= page.named
    }
  }
  const named = [...byKey.values()].filter((v) => v.named)
  if (named.length === 0) return []
  const counts = named.map((v) => v.ids.length).sort((a, b) => a - b)
  const usual = counts[Math.floor(counts.length / 2)]
  const whole = named
    .filter((v) => v.ids.length >= usual * 0.5 && v.ids.length <= usual * 1.5)
    .sort((a, b) => preference(a) - preference(b) || a.number - b.number || a.voice.localeCompare(b.voice))
  const families = new Set<string>()
  const picked: string[][] = []
  for (const voice of whole) {
    if (families.has(voice.family)) continue
    families.add(voice.family)
    picked.push(voice.ids)
    if (picked.length === REFERENCE_VOICES) break
  }
  return picked
}

/**
 * The reference pages two voices give: when every read page of the shorter
 * one matches a page of the other at the level that places a page, the pages
 * of both that match the other voice. Null when they do not match, or when
 * no page of one was read.
 */
export function matchVoices(
  a: string[],
  b: string[],
  features: ReadonlyMap<string, MusicFeatures>,
  pile: MusicPile,
): string[] | null {
  const read = (ids: string[]) => ids.flatMap((id) => (features.has(id) ? [{ id, music: features.get(id) as MusicFeatures }] : []))
  const [pagesA, pagesB] = [read(a), read(b)]
  if (pagesA.length === 0 || pagesB.length === 0) return null
  const fromA = new Set<string>()
  const fromB = new Set<string>()
  for (const x of pagesA) {
    for (const y of pagesB) {
      if (barScore(x.music, y.music, pile) < MUSIC_PLACE.score) continue
      fromA.add(x.id)
      fromB.add(y.id)
    }
  }
  const whole = pagesA.length <= pagesB.length ? fromA.size === pagesA.length : fromB.size === pagesB.length
  return whole ? [...fromA, ...fromB] : null
}

/** What to do next for a set's reference. */
export type ReferenceStep =
  /** Read these pages (or wait for them), then ask again. */
  | { kind: "read"; pageIds: string[] }
  /** The set's reference pages: none when no two voices match. */
  | { kind: "done"; pageIds: string[] }

/**
 * The next step for a set with these voices (`referenceVoices`). `answered`
 * holds the pages the reader is done with, read or failed. The third voice
 * is only read when the first two do not match.
 */
export function nextReferenceStep(
  voices: string[][],
  answered: ReadonlySet<string>,
  features: ReadonlyMap<string, MusicFeatures>,
  pile: MusicPile,
): ReferenceStep {
  if (voices.length < 2) return { kind: "done", pageIds: [] }
  for (let last = 1; last < voices.length; last++) {
    const missing = voices.slice(0, last + 1).flatMap((ids) => ids.filter((id) => !answered.has(id)))
    if (missing.length > 0) return { kind: "read", pageIds: missing }
    for (let first = 0; first < last; first++) {
      const pageIds = matchVoices(voices[last], voices[first], features, pile)
      if (pageIds !== null) return { kind: "done", pageIds }
    }
  }
  return { kind: "done", pageIds: [] }
}
