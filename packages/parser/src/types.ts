export type Clef = "treble" | "bass" | "c" | "percussion"

export interface InstrumentEntry {
  /** Canonical instrument name. For a shared part (one sheet whose label
   *  names several instruments) the names joined with "+", in label order:
   *  "trombone+baritone+bassoon" (`sharedPartNames` in groups.ts). */
  name: string
  /** Transposition key, e.g. "Bb", "Eb", "F". Empty string if not specified. */
  key: string
  /** Voice number (1, 2, 3 …), `SOLO_VOICE` (0) for a solo part or
   *  `JUNIOR_VOICE` for a junior part. */
  voice: number
  raw: string
  /** The printed label of a shared part, cleaned for display ("Trombones /
   *  Baritone BC / Bassoon", "1st Bb Cornet/Trumpet"). Only on shared parts:
   *  there the label is the voice's name. */
  label?: string
  /** Only on a percussion part read from a stacked block of equipment names
   *  with no "Percussion" line ("Snare Drum" / "Bass Drum"): the instruments
   *  the block names. Such a part is "percussion" by convention, not by
   *  print, so a set that also has a printed "Percussion" part can tell the
   *  two apart (`separateEquipmentParts` in core's analyze stage). */
  equipment?: string[]
  /** Clef detected from musical symbols. Present only when Vision OCR detects a clef. */
  clef?: Clef
  /** Position-based confidence score (0–1). Present only when Y-position data is available. */
  score?: number
  /** 1-based physical page number within the voice, parsed from trailing
   *  markers like "- 2", "(2)", "p. 2". Undefined when the header has no
   *  marker — treat as page 1 for comparison. */
  pageIndex?: number
}

export interface Credits {
  composers: string[]
  lyricists: string[]
  arrangers: string[]
  recordingArtists: string[]
}

export interface ConfidenceDetail {
  overall: number
  title: number
  credits: number
  instruments: number
}

export interface VoiceGroup {
  name: string
  key: string
  voices: number[]
  clef?: Clef
  /** The original overview listing line this group was derived from. */
  raw: string
  /** The printed label of a shared part (see `InstrumentEntry.label`). */
  label?: string
}

/** `overview` is an instrument list; `score` a page of the full score. */
export type PageType = "instrument" | "overview" | "score" | "cover"

export interface ParseResult {
  title: string
  credits: Credits
  instruments: InstrumentEntry[]
  confidence: ConfidenceDetail
  pageType: PageType | null
  raw: string
  /** The part of a flex arrangement the page prints in its header ("Part 3 in
   *  F", "Super Part"), read on any page (`readFlexPart`). */
  flexPart?: string
  /** How many numbered parts the piece has, from a flex score's staves or the
   *  info sheet of a flex series. */
  flexPartCount?: number
}
