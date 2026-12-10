/**
 * Bar facts: what the OMR service reads from a page, bar by bar.
 *
 * A reduced copy of the notes on the page: enough to say whether two pages
 * show the same bars of one piece, not enough to play from. It is still
 * licensed music, so it is treated like the page image: stored as a blob,
 * never logged, and tooling prints scores and counts only (docs/spec,
 * *Batch ingestion* → *Matching by music*).
 *
 * The service (`apps/omr`, `bar_facts.py`) writes this shape. Nothing here
 * reads MusicXML.
 */

/** Attack positions are kept to 1/12 of a quarter note, 8 quarter notes a bar at most. */
export const ONSET_GRID = 12
export const ONSET_POSITIONS = 96

export interface BarFacts {
  /** The bar's rhythm as one token: "R" for a bar of rest, else every note
   *  and rest in time order with its length ("n1 n1/2 r1/2"). Only ever
   *  compared for equality. */
  rhythm: string
  /** The bar holds nothing but rest. */
  rest: boolean
  /** Where notes start, in 1/12 of a quarter note from the bar's start. */
  onsets: number[]
  /** The pitch class sounding longest in each quarter note of the bar, with
   *  the key signature taken out (so a B-flat part and a C part agree), or
   *  -1 for none. */
  beats: number[]
  /** Dynamic marks written in the bar ("p", "f", "sf"), each once. */
  dynamics: string[]
  /** The bar is covered by a multi-bar rest. OMR often misreads its number,
   *  so skipping such a bar costs little in the alignment. */
  inMultiRest: boolean
  /** The bar starts a system. */
  newSystem: boolean
  /** Key signature in force, in fifths (-2 is two flats). */
  key: number
}

export interface PageBarFacts {
  version: 1
  bars: BarFacts[]
}

/** More bars than any page holds: a guard against a broken reading. */
const MAX_BARS = 600

const isCount = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max

function parseBar(value: unknown): BarFacts | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  const { rhythm, rest, onsets, beats, dynamics, inMultiRest, newSystem, key } = v
  if (typeof rhythm !== "string" || rhythm.length === 0 || rhythm.length > 2000) return null
  if (typeof rest !== "boolean" || typeof inMultiRest !== "boolean" || typeof newSystem !== "boolean") return null
  if (typeof key !== "number" || !Number.isInteger(key) || Math.abs(key) > 7) return null
  if (!Array.isArray(onsets) || onsets.length > ONSET_POSITIONS || !onsets.every((o) => isCount(o, ONSET_POSITIONS - 1))) return null
  if (!Array.isArray(beats) || beats.length > 64) return null
  if (!beats.every((b) => typeof b === "number" && Number.isInteger(b) && b >= -1 && b <= 11)) return null
  if (!Array.isArray(dynamics) || dynamics.length > 16) return null
  if (!dynamics.every((d) => typeof d === "string" && d.length > 0 && d.length <= 16)) return null
  return {
    rhythm,
    rest,
    onsets: onsets as number[],
    beats: beats as number[],
    dynamics: [...new Set(dynamics as string[])],
    inMultiRest,
    newSystem,
    key,
  }
}

/**
 * Bar facts as they come from the service or from storage, checked. Null
 * for anything that is not exactly this shape: the caller then treats the
 * page as not read.
 */
export function parseBarFacts(value: unknown): PageBarFacts | null {
  if (typeof value !== "object" || value === null) return null
  const { version, bars } = value as Record<string, unknown>
  if (version !== 1 || !Array.isArray(bars) || bars.length > MAX_BARS) return null
  const parsed = bars.map(parseBar)
  return parsed.every((b): b is BarFacts => b !== null) ? { version: 1, bars: parsed } : null
}
