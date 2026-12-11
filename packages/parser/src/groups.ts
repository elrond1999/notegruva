export type InstrumentGroupKey =
  | "floyte"
  | "obo"
  | "klarinett"
  | "bass-klarinett"
  | "fagott"
  | "saksofon"
  | "kornett-trompet"
  | "horn"
  | "baryton-euphonium"
  | "trombone"
  | "tuba-bass"
  | "slagverk"
  | "annet"
  | "ikke-instrument"

export interface InstrumentGroupDefinition {
  key: InstrumentGroupKey
  displayName: string
  sortOrder: number
}

export const INSTRUMENT_GROUPS: InstrumentGroupDefinition[] = [
  { key: "floyte", displayName: "Fløyte", sortOrder: 2 },
  { key: "obo", displayName: "Obo", sortOrder: 3 },
  { key: "klarinett", displayName: "Klarinett", sortOrder: 4 },
  { key: "bass-klarinett", displayName: "Bass klarinett", sortOrder: 5 },
  { key: "fagott", displayName: "Fagott", sortOrder: 6 },
  { key: "saksofon", displayName: "Saksofon", sortOrder: 7 },
  { key: "kornett-trompet", displayName: "Kornett/Trompet", sortOrder: 8 },
  { key: "horn", displayName: "Horn", sortOrder: 9 },
  { key: "baryton-euphonium", displayName: "Baryton/Euphonium", sortOrder: 10 },
  { key: "trombone", displayName: "Trombone", sortOrder: 11 },
  { key: "tuba-bass", displayName: "Tuba/Bass", sortOrder: 12 },
  { key: "slagverk", displayName: "Slagverk", sortOrder: 13 },
  { key: "annet", displayName: "Annet", sortOrder: 14 },
  { key: "ikke-instrument", displayName: "Ikke instrument", sortOrder: 15 },
]

const GROUP_BY_KEY = new Map<string, InstrumentGroupDefinition>(
  INSTRUMENT_GROUPS.map((g) => [g.key, g]),
)

/**
 * Maps every canonical instrument name to its group key.
 * Unknown instruments fall back to "ikke-instrument" via getInstrumentGroup().
 */
export const INSTRUMENT_TO_GROUP: Record<string, InstrumentGroupKey> = {
  // Fløyte
  piccolo: "floyte",
  flute: "floyte",
  "alto flute": "floyte",

  // Obo
  oboe: "obo",
  "english horn": "obo",

  // Klarinett
  clarinet: "klarinett",
  "alto clarinet": "klarinett",

  // Bass klarinett
  "bass clarinet": "bass-klarinett",
  "contrabass clarinet": "bass-klarinett",

  // Fagott
  bassoon: "fagott",
  contrabassoon: "fagott",

  // Saksofon
  "soprano sax": "saksofon",
  "alto sax": "saksofon",
  "tenor sax": "saksofon",
  "baritone sax": "saksofon",
  "bass sax": "saksofon",
  saxophone: "saksofon",

  // Kornett/Trompet
  trumpet: "kornett-trompet",
  cornet: "kornett-trompet",
  flugelhorn: "kornett-trompet",
  "piccolo trumpet": "kornett-trompet",

  // Horn
  horn: "horn",
  "tenor horn": "horn",

  // Baryton/Euphonium
  baritone: "baryton-euphonium",
  euphonium: "baryton-euphonium",

  // Trombone
  trombone: "trombone",
  "tenor trombone": "trombone",
  "bass trombone": "trombone",
  "alt trombone": "trombone",

  // Tuba/Bass
  tuba: "tuba-bass",
  sousaphone: "tuba-bass",
  // Not an instrument: a part named by its label (`NAMED_PARTS` in
  // instruments.ts).
  "bass line reinforcement": "tuba-bass",
  "convertible bass line": "tuba-bass",

  // Slagverk
  percussion: "slagverk",
  "mallet percussion": "slagverk",
  timpani: "slagverk",
  xylophone: "slagverk",
  vibraphone: "slagverk",
  marimba: "slagverk",
  bells: "slagverk",
  "snare drum": "slagverk",
  "bass drum": "slagverk",
  cymbals: "slagverk",
  "tenor drums": "slagverk",
  drums: "slagverk",
  "drum set": "slagverk",
  melodisk: "slagverk",

  // Annet
  piano: "annet",
  organ: "annet",
  harp: "annet",
  synthesizer: "annet",
  "string bass": "annet",
  cello: "annet",
  "electric bass": "annet",
  "electric guitar": "annet",

  // Ikke instrument
  vocal: "ikke-instrument",
}

/**
 * A shared part: one sheet that several instruments play from, printed with
 * a label that names them all ("Trombones / Baritone BC / Bassoon",
 * "Oboe-Bells", "1st Bb Cornet/Trumpet"). Its `name` is the canonical names
 * the label gives, in label order, joined with this sign
 * ("trombone+baritone+bassoon"). No plain instrument name holds the sign, so
 * a shared part is another voice than a plain part of any of its instruments
 * everywhere a voice is keyed by name.
 */
export const SHARED_PART_SEPARATOR = "+"

/** The instruments a voice name stands for: one for a plain part, all of
 *  them, in label order, for a shared part. */
export function sharedPartNames(name: string): string[] {
  return name.split(SHARED_PART_SEPARATOR).filter(Boolean)
}

/** True when the name is a shared part's (it names two or more instruments). */
export function isSharedPart(name: string): boolean {
  return name.includes(SHARED_PART_SEPARATOR)
}

/** The voice name of a part shared by `names` (label order, no repeats). */
export function sharedPartName(names: readonly string[]): string {
  return [...new Set(names)].join(SHARED_PART_SEPARATOR)
}

/** A shared part sits in the group of the first instrument its label names. */
export function getInstrumentGroup(name: string): InstrumentGroupKey {
  const first = isSharedPart(name) ? sharedPartNames(name)[0] : name
  return INSTRUMENT_TO_GROUP[first] ?? "ikke-instrument"
}

export function getInstrumentGroupDefinition(key: InstrumentGroupKey): InstrumentGroupDefinition {
  const def = GROUP_BY_KEY.get(key)
  if (def) return def
  return GROUP_BY_KEY.get("ikke-instrument")!
}
