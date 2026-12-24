import type { Clef, InstrumentEntry, VoiceGroup } from "./types.js"
import { getInstrumentGroup, sharedPartName, sharedPartNames } from "./groups.js"

const CLEF_TOKEN_PATTERN = /\[(treble|bass|c|percussion)-clef\]/gi
const KEY_TOKEN_PATTERN = /\[key:([A-Ga-g][b#]?)\]/g

/**
 * Match clef indicators in parentheses: `(Bass Clef)`, `(Treble Clef)`,
 * `(B.C.)`, `(T.C.)` (with optional spaces/periods). These are
 * disambiguators on overview lines that also mark the rest of the
 * parenthetical as non-voice content.
 */
const PAREN_CLEF_PATTERN = /\(\s*(?:(treble|bass)\s+clef|([bt])\.?\s*c\.?)\s*\)/i

/**
 * Match bare B.C. / T.C. clef abbreviations outside parens. Requires at
 * least one period between the letters to avoid matching unrelated "BC"/"TC"
 * substrings (company names, OCR artifacts).
 */
const BARE_CLEF_PATTERN = /\b([bt])\.\s*c\.?(?!\w)/i

/**
 * Match a written-out "Treble Clef" / "Bass Clef" outside parens. "World
 * Parts" editions print it on page 1 ("Bb TUBA Treble Clef", "Tuba in Eb
 * Treble Clef" on the overview) and switch to "T. C." on later pages; without
 * this page 1 lost its clef and landed in another voice than pages 2 and 3.
 */
const BARE_CLEF_WORD_PATTERN = /\b(treble|bass)\s+clef\b/i

/**
 * A bare capital "TC" / "BC" with no periods ("Euphonium (Baritone) TC").
 * Case-sensitive and read only on T.C./B.C.-variant instruments
 * (`hasVariableClef`), where nothing else on the label spells it.
 */
const BARE_CAPITAL_CLEF_PATTERN = /(?<![A-Za-z.])([TB])C\.?(?![A-Za-z])/

/**
 * The voice number of a solo part ("Solo Clarinet Bb", "Bb Trumpet Solo with
 * Concert Band", "Vocal Solo"). Solo arrangements ship a solo part next to the
 * ordinary 1st/2nd parts of the same instrument, so it needs its own voice:
 * read as voice 1 it collides with "Clarinet 1" and gets filed (or deduped)
 * into it. 0 keeps every `name|key|voice` key distinct with no schema change,
 * and sorts the solo part before voice 1.
 */
export const SOLO_VOICE = 0

/**
 * "Solo" anywhere in the label. "Soli" (a section-plays-together marking) is
 * a different word and does not match.
 */
const SOLO_PATTERN = /\bsolo\b/i

/**
 * The voice number of a junior part ("Junior Flute", "Junior Bb Clarinet"): an
 * easier part some publishers print beside the ordinary ones. Read as voice 1 it
 * hid the real 1st Flute of "Chicken Run" as a copy (2026-12-10). High, so it
 * sorts after the numbered voices and no printed number reaches it.
 */
export const JUNIOR_VOICE = 99

/** "Junior" on a label; "Junior Band" is who the edition is for. */
const JUNIOR_PATTERN = /\bjunior\b(?!\s+(?:band|korps))/i

/** The word a voice goes by instead of a number, or null for a numbered voice. */
export function voiceWord(voice: number): "solo" | "junior" | null {
  if (voice === SOLO_VOICE) return "solo"
  return voice === JUNIOR_VOICE ? "junior" : null
}

interface InstrumentDef {
  canonical: string
  aliases: string[]
}

// Dutch names ("KLARINET", "FLUIT", "HOBO", "FAGOT", "SAXOFOON", "BUGEL",
// "HOORN", "BATTERIE", "Bas Eb") are printed on Dutch fanfare editions such as
// Molenaar's: on 2026-11-16 a third of "Kleine Speelmuziek" had no part.
const INSTRUMENTS: InstrumentDef[] = [
  // Woodwinds — flutes
  { canonical: "piccolo trumpet", aliases: ["piccolo trumpet"] },
  { canonical: "piccolo", aliases: ["piccolo", "picc."] },
  { canonical: "alto flute", aliases: ["alto flute", "altfløyte"] },
  { canonical: "flute", aliases: ["flute", "fløyte", "fluit", "fl."] },

  // Woodwinds — double reeds
  { canonical: "oboe", aliases: ["oboe", "obo", "hobo"] },
  { canonical: "english horn", aliases: ["english horn", "cor anglais", "engelskhorn"] },
  { canonical: "contrabassoon", aliases: ["contrabassoon", "kontrafagott"] },
  { canonical: "bassoon", aliases: ["bassoon", "fagott", "fagot", "bsn."] },

  // Woodwinds — clarinets
  { canonical: "contrabass clarinet", aliases: ["contrabass clarinet", "contra bass clarinet", "contra-bass clarinet", "kontrabassklarinett", "kontrabass klarinett"] },
  { canonical: "bass clarinet", aliases: ["bass clarinet", "bass clarinct", "bass clar", "bassklarinett", "basklarinet", "bas klarinet", "b. cl.", "b.cl.", "bcl."] },
  { canonical: "alto clarinet", aliases: ["alto clarinet", "altklarinett", "alt klarinet", "altklarinet", "a. cl.", "a.cl."] },
  { canonical: "clarinet", aliases: ["clarinet", "klarinett", "klarinet", "cl."] },

  // Woodwinds — saxophones
  { canonical: "soprano sax", aliases: ["soprano sax", "soprano saxophone", "sopransaksofon"] },
  { canonical: "alto sax", aliases: ["alto sax", "alto saxophone", "altsaksofon", "alt saxofoon", "altsaxofoon", "altsax", "a. sax"] },
  { canonical: "tenor sax", aliases: ["tenor sax", "tenor saxophone", "tenorsaksofon", "tenor saxofoon", "tenorsaxofoon", "tenorsax", "t. sax"] },
  { canonical: "baritone sax", aliases: ["baritone sax", "baritone saxophone", "barytonsaksofon", "bariton saxofoon", "baritonsaxofoon", "barytonsax", "bari sax", "b. sax", "baritonsax"] },
  { canonical: "bass sax", aliases: ["bass sax", "bass saxophone", "bassaksofon"] },
  { canonical: "saxophone", aliases: ["saxophone", "saksofon", "saxofoon", "sax"] },

  // Brass — high brass
  { canonical: "trumpet", aliases: ["trumpet", "trompet", "tpt.", "rumpet"] },
  { canonical: "cornet", aliases: ["cornet", "kornett", "corner"] },
  { canonical: "flugelhorn", aliases: ["flugelhorn", "flygelhorn", "flügelhorn", "flugel", "bugel"] },

  // Brass — horns
  { canonical: "tenor horn", aliases: ["tenor horn", "tenorhorn"] },
  { canonical: "horn", aliases: ["french horn", "f horn", "fhorn", "horn", "hom", "valthorn", "hoorn"] },

  // Brass — low brass
  { canonical: "baritone", aliases: ["baritone t.c.", "baritone b.c.", "baritone", "baryton"] },
  { canonical: "euphonium", aliases: ["euphonium", "eufonium"] },
  { canonical: "tenor trombone", aliases: ["tenor trombone"] },
  { canonical: "bass trombone", aliases: ["bass trombone", "basstrombone"] },
  { canonical: "alt trombone", aliases: ["alt trombone", "alttrombone"] },
  { canonical: "trombone", aliases: ["trombone", "tbn."] },
  // Brass-band basses are tubas. They are always key-qualified on the page
  // ("Eb Bass" / "Bb Bass" / "BBb Bass"), so we match those forms rather than a
  // bare "bass" — a bare alias would mis-grab abbreviated cues and labels where
  // "Bass" is a modifier ("Bass Cl.", "Bass Tbn."). `keyFromAlias` pulls the
  // transposition (Eb/Bb) straight out of the alias, keeping the two bass
  // voices in distinct slots. Plural "Basses" stays as a keyless catch-all.
  // The "b bass" / "e bass" forms catch OCR that dropped the flat glyph from
  // "Bb Bass" / "Eb Bass" — safe here because a B♮/E♮ brass-band bass doesn't
  // exist, so `keyFromAlias` reads them back as Bb / Eb.
  // The flat is matched as text, so each way it reaches us needs its own
  // alias: the real glyph ("B♭ Bass") and OCR's "h" for it ("Bh Bass").
  { canonical: "tuba", aliases: [
    "tuba", "basses", "eb bass", "bb bass", "bbb bass", "f bass", "c bass", "b bass", "e bass", "eb bas", "bb bas", "bas eb", "bas bb",
    "e♭ bass", "b♭ bass", "bb♭ bass", "eh bass", "bh bass", "bbh bass", "e♭ bas", "b♭ bas",
    "bas e♭", "bas b♭", "bas eh", "bas bh",
  ] },
  { canonical: "sousaphone", aliases: ["sousaphone", "sousafon"] },

  // Strings
  { canonical: "string bass", aliases: ["string bass", "double bass", "contrabass", "kontrabass"] },
  { canonical: "cello", aliases: ["cello", "violoncello"] },
  // Rhythm-section electric bass. The "el. bass" forms are deliberately longer
  // than the bare "bass" tuba alias so they win under longest-first matching —
  // a brass-band "El. Bass/Guitar/Keyboards" part is the rhythm bass, not a tuba.
  { canonical: "electric bass", aliases: ["electric bass", "bass guitar", "el. bass", "el.bass", "el-bass"] },
  { canonical: "electric guitar", aliases: ["electric guitar", "el-gitar", "el.gitar"] },

  // Percussion
  { canonical: "drum set", aliases: ["drum set", "drumset", "trommesett", "drum kit", "batterie"] },
  { canonical: "snare drum", aliases: ["snare drum", "skarptromme", "snare"] },
  { canonical: "bass drum", aliases: ["bass drum", "stortromme"] },
  { canonical: "cymbals", aliases: ["cymbals", "cymbal", "bekken"] },
  // The tenor drums of a marching drumline: three to five small drums that
  // one player carries. Publishers name the part by how many drums it has.
  // Only the whole printed labels are aliases: "Tenor Drum" and a bare "Toms"
  // stand as equipment notes inside the music on many pages (2026-12-10).
  { canonical: "tenor drums", aliases: ["quad toms", "quint toms", "tri-toms", "tri toms"] },
  // "Klokke spill": a handwritten part OCR read as two words (Store Bergan,
  // "A Snowy Christmas Day", 2026-12-01).
  { canonical: "bells", aliases: ["bells", "mallets", "glockenspiel", "klokkespill", "klokke spill"] },
  { canonical: "xylophone", aliases: ["xylophone", "xylofon"] },
  { canonical: "vibraphone", aliases: ["vibraphone", "vibrafon"] },
  { canonical: "marimba", aliases: ["marimba"] },
  { canonical: "melodisk", aliases: ["melodisk"] },
  { canonical: "timpani", aliases: ["timpani", "pauker"] },
  { canonical: "drums", aliases: ["drums"] },
  // A part of its own next to "Percussion I"/"Percussion II". Under the bare
  // "percussion" alias it read as percussion voice 1 and merged with
  // Percussion I (The Great Locomotive Chase overview, 2026-11-03).
  { canonical: "mallet percussion", aliases: ["mallet percussion", "mallet perc.", "mallet perc"] },
  { canonical: "percussion", aliases: ["percussion", "perkusjon", "slagverk", "slagwerk", "perc.", "perc"] },

  // Keyboard & other
  { canonical: "piano", aliases: ["piano"] },
  { canonical: "organ", aliases: ["organ", "orgel"] },
  { canonical: "harp", aliases: ["harp", "harpe"] },
  // The keyboard part of a drumline piece, printed "Synth". A whole-word
  // alias (`WHOLE_WORD_ALIASES`).
  { canonical: "synthesizer", aliases: ["synthesizer", "synth"] },

  // Vocal — routed to "ikke-instrument" group
  { canonical: "vocal", aliases: ["vocals", "vocal", "vokal", "voice", "sang", "chorus", "choir", "kor"] },
]

/**
 * Parts whose printed name is not an instrument. Hal Leonard prints "Bass
 * Line Reinforcement", an extra bass part next to the tuba; overviews often
 * leave it out. Such a part is a voice of its own, named by its label, with
 * no key and no number: the same shape as a voice a person makes with "Ny
 * stemme" (docs/spec.md, *Voices made by hand*), so both give one voice. The
 * name is deliberately not a canonical instrument. Its section is in
 * `INSTRUMENT_TO_GROUP` (groups.ts).
 *
 * `name` is the label lower-cased. Add a name here when people keep typing
 * it in "Ny stemme" (the `voice_name_corrections` log).
 */
const NAMED_PARTS: ReadonlyArray<{ name: string; label: string }> = [
  { name: "bass line reinforcement", label: "Bass Line Reinforcement" },
  { name: "convertible bass line", label: "Convertible Bass Line" },
]

/** A named part's label counts in this top share of the page only. A part
 *  page prints it in the header (measured: 0.05 to 0.13 down). The set's
 *  cover can print the same words lower down as a selling point ("TEACHING
 *  AIDS / BASS LINE REINFORCEMENT", 0.45 down), and that is not a part. */
const NAMED_PART_TOP_SHARE = 0.25

const lettersOf = (text: string): string => text.toLowerCase().replace(/[^a-z]/g, "")

/** The named part a line spells and nothing else (a page marker like "- 2"
 *  may follow), or undefined. */
export function namedPartOf(line: string): { name: string; label: string } | undefined {
  const letters = lettersOf(stripSymbolTokens(line))
  return NAMED_PARTS.find((p) => lettersOf(p.name) === letters)
}

// Sort aliases longest-first within each instrument for greedy matching
const SORTED_INSTRUMENTS: InstrumentDef[] = INSTRUMENTS.map((def) => ({
  ...def,
  aliases: [...def.aliases].sort((a, b) => b.length - a.length),
}))

// Build a flat list of all aliases sorted longest-first for matching priority
const ALL_ALIASES: { canonical: string; alias: string }[] = SORTED_INSTRUMENTS
  .flatMap((def) => def.aliases.map((alias) => ({ canonical: def.canonical, alias })))
  .sort((a, b) => b.alias.length - a.alias.length)

/**
 * Aliases that must match as whole words — a word boundary is required on
 * BOTH sides, not just before. The matcher otherwise lets an alias match the
 * START of a longer word so inflected forms still hit (e.g. "flute" inside
 * "Flutes", "klarinett" inside "Klarinetter"). That prefix latitude misfires
 * on very short aliases that are also the start of an unrelated word — notably
 * "kor" (choir → vocal) matching "korps" / "korpsbesetning" (Norwegian for
 * band / band-instrumentation). The latter appears in the arranger credit
 * "Arr. for fleksibel korpsbesetning" printed on most Norwegian covers and
 * would otherwise tag the whole title page as a vocal part. The same goes
 * for "hom" (OCR's misread of "Horn") in "Home for Christmas" and "A Home
 * Alone Christmas" (on 2026-11-17, 20 of 21 parts of the first became horn
 * 1 and lost their title), "sang" (song) in the title "Sangen fra Nord", and
 * "synth" in "synthetic".
 */
const WHOLE_WORD_ALIASES = new Set(["kor", "hom", "sang", "synth"])

const OPT_PATTERN = /\(opt\.?\)/gi

/**
 * Marks a part the publisher prints as optional: "Opt. SATB Choir",
 * "Piano (opt.)", "Optional Bass", "Strings ad lib.", "Valgfri kor". A set
 * can be complete without it, so an overview entry carrying it is not a
 * missing voice when no page matches.
 */
const OPTIONAL_PART_PATTERN = /\b(?:opt\b\.?|optional\b|ad\.?\s?lib\b|valgfri)/i

/** True when an overview label marks the part as optional. */
export function isOptionalPart(raw: string): boolean {
  return OPTIONAL_PART_PATTERN.test(raw)
}

/**
 * Function words that signal prose/narrative text. Legit overview listing
 * lines rarely contain more than one of these (e.g. "Horns in F" has a
 * single "in"), while sentences from cover letters easily hit two or more.
 */
const FUNCTION_WORDS = new Set([
  "the", "a", "an", "and", "is", "was", "has", "have", "are", "be", "to",
  "at", "for", "by", "in", "on", "of", "with", "as", "this", "that", "it",
  "from", "about", "which",
])

/**
 * Verb forms that signal prose. Instrument-list lines almost never include
 * a finite verb — they're noun phrases like "1st Bb Clarinet" or "Bells &
 * Cymbals" — while director-letter sentences (e.g. "where drums are
 * playing.") cleanly contain one.
 */
const SENTENCE_VERBS = new Set([
  "is", "are", "was", "were", "be", "been", "being",
  "has", "have", "had",
  "do", "does", "did", "done",
  "would", "should", "could", "will", "shall", "may", "might", "must", "can",
])

/**
 * A line is considered narrative (and skipped for instrument matching) when
 * one of these holds:
 *  1. It's a long sentence: doesn't start with a count prefix, ≥7 words, and
 *     ≥2 function words. Catches cover-letter prose like "organ-like tone at
 *     the Religioso. Deck the Halls is".
 *  2. It's a short sentence fragment: ends with sentence punctuation
 *     (`.`, `!`, `?`), has ≥3 words, and contains a finite verb. Catches
 *     short director-note sentences like "where drums are playing." whose
 *     instrument substring would otherwise match. Instrument labels can
 *     also end with `.` (e.g. "Solo Trumpet."), but they don't carry verbs.
 */
function isNarrativeLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false
  if (/^\d/.test(trimmed)) return false
  const words = trimmed.split(/\s+/)

  if (words.length >= 7) {
    let functionWordCount = 0
    for (const word of words) {
      const normalized = word.toLowerCase().replace(/[^a-z]/g, "")
      if (FUNCTION_WORDS.has(normalized)) functionWordCount++
    }
    if (functionWordCount >= 2) return true
  }

  if (/[.!?]$/.test(trimmed) && words.length >= 3) {
    for (const word of words) {
      const normalized = word.toLowerCase().replace(/[^a-z]/g, "")
      if (SENTENCE_VERBS.has(normalized)) return true
    }
  }

  return false
}

/**
 * A tracklist line is a numbered title entry like "4. JINGLE BELLS" or
 * "2- DECK THE HALLS" that appears on publisher title pages. Its shape
 * overlaps with overview copy-count entries ("2-1st Trombone"), but the
 * tail is a title — usually all-uppercase prose, not an instrument name.
 */
function isTracklistLine(line: string): boolean {
  if (isDotOrdinalLabel(line)) return false
  const m = /^\d+\s*[.\-–]\s*(.+)$/.exec(line.trim())
  if (!m) return false
  const tail = m[1].trim()
  const words = tail.split(/\s+/).filter(Boolean)
  if (words.length < 2) return false
  const letters = tail.replace(/[^a-zA-Z]/g, "")
  if (letters.length < 4) return false
  const upperCount = letters.replace(/[^A-Z]/g, "").length
  return upperCount / letters.length >= 0.8
}

/**
 * Where the rest of a line names other parts than the page's own:
 *  - after a cue: "Cue: Horn", "Cue Bass Cl.", "6 Cue: Oboe solo". A part
 *    prints another part's notes in small size so the player can find their
 *    way back in, and names that part after the word.
 *  - after "with" or "w/": "57 Solo w/Clarinets", "Bb Trumpet Solo with
 *    Concert Band". Who plays along, not who reads the page.
 *  - after the French "à déf." (à défaut de): "à déf. Picc." is played when
 *    there is no piccolo. It filed two backs of a 1st Flute under piccolo.
 * Seen 2026-11-09 (set `4AiMZ2mamfd97EJ2UltwG`): pages whose header the scanner
 * cut off were filed as "oboe solo" from 1st Trumpet's "Cue: Oboe Solo (St.
 * Mute)", as "horn" from a trombone's "Cue: Horn", and, once cues were
 * skipped, as "clarinet solo" from the same trumpet page's "Solo w/Clarinets".
 */
const OTHER_PARTS_PATTERN = /(?:^|[^a-z])(?:cues?(?![a-z])|w\/|with(?![a-z])|[àa]\s*d[ée]f(?:\.|aut))/i

/**
 * What makes a number an ordinal: the English "2nd", the Dutch "2e", "2de" and
 * "1ste", the Norwegian "1ste", "2den", "2nen", "2dre", "3die" and "3dje".
 */
const ORDINAL_SUFFIX = "(?:st|nd|rd|th|e|ste|de|den|dre|nen|die|dje)"

/**
 * The Norwegian (and German) ordinal, a number and a dot in front of the name:
 * "2. Klarinett", "3. Bb kornett", "1. og 2. horn". The dot of a decimal is
 * none.
 */
const DOT_ORDINAL = "[1-6]\\.(?=\\s*(?:$|\\p{L}|[-–/&+]\\s*\\d\\.))"

/**
 * Strip leading copy-count number from overview listing lines.
 * Matches "4- ", "6-", "2 ", "1 " but not an ordinal ("2nd", "2e",
 * "2. Klarinett"). In either case: "2ND Bb TRUMPET" lost its 2 and read as
 * trumpet 1, so 2nd and 3rd parts were paired as copies of one page (*Holiday
 * Cheers*, 2026-11-22).
 */
const COUNT_PREFIX = new RegExp(`^(?!${DOT_ORDINAL})\\d+(?!\\d|${ORDINAL_SUFFIX}\\b)\\s*[-–]?\\s*`, "iu")

/** A lone capital B or E at the end of the text before the instrument name. */
// Also the flat printed apart from its letter: "B b Contrabass Clarinet"
// (set OaoNLHL0MI5nlZ2jaPsWK, where the Bb part's later pages lost their key
// and became a third contrabass clarinet part next to the Bb and Eb ones).
const DROPPED_FLAT_PREFIX = /(?:^|\s)([BE])(?:\s+[b♭])?$/

const ROMAN_MAP: [RegExp, number][] = [
  [/\bIV\b/g, 4],
  [/\bIII\b/g, 3],
  [/\bII\b/g, 2],
  [/\bI\b/g, 1],
]

const ORDINAL_WORD_MAP: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
}

const NUMERIC_ORDINAL_PATTERN = new RegExp(`\\b(\\d+)${ORDINAL_SUFFIX}\\b`, "gi")

/**
 * OCR wobble: the digit 1 is routinely mis-read as a lowercase L, so "1st"
 * comes back as "lst". Normalise as a whole word only — an "lst" with
 * letters attached isn't a misread ordinal. Applied once at the top of
 * matchInstruments so both voice parsing and the preserved raw text see
 * the corrected form.
 */
const LST_OCR_PATTERN = /\blst\b/gi

/** The text before the instrument name when it is dot ordinals and nothing else
 *  ("2.", "1. og 2."; the key is already taken out). In "1. O Little Town Of
 *  Bethlehem (3rd) Bb Clarinet" the number is the song's. */
const DOT_ORDINALS_ONLY = /^(?:[1-6]\.\s*(?:(?:og|en|und)(?![a-zæøå])|[-–/&+])?\s*)+$/i

/** Names of B flat instruments in their English spelling. */
const ENGLISH_NAME = /clarin[ce]t|saxophone|\bsax\b|rumpet|corne[tr]|\bbass\b/

/**
 * "3." in front of an English name is no ordinal: OCR reads "B♭ Bass Clarinet"
 * as "3. Bass Clarinet" (*Statue of Liberty*), and English parts print "3rd".
 */
function parseDotOrdinals(before: string, alias: string): number[] {
  if (/^3\.$/.test(before.trim()) && ENGLISH_NAME.test(alias.toLowerCase())) return []
  return DOT_ORDINALS_ONLY.test(before) ? [...before.matchAll(/\d/g)].map((m) => Number(m[0])) : []
}

function normalizeLstOcr(text: string): string {
  return text.replace(LST_OCR_PATTERN, "1st")
}

/**
 * OCR wobble: Roman numerals after a percussion part name routinely come
 * back with the capital I misread as lowercase L ("Percussion Il:" for
 * "Percussion II:"). Normalise only tokens that contain at least one
 * lowercase `l` — a clean "Percussion I" or a digit form ("Percussion 1")
 * passes through untouched, and the percussion-name anchor keeps the fix
 * away from legitimate words like Italian titles ("Il Silenzio").
 */
const PERCUSSION_ROMAN_OCR_PATTERN =
  /\b([Pp]ercussion|[Pp]erkusjon|[Ss]lagverk)\s+((?=[Il]*l)[Il]{1,3})(?![a-z0-9])/g

function normalizePercussionRoman(text: string): string {
  return text.replace(
    PERCUSSION_ROMAN_OCR_PATTERN,
    (_m, name: string, roman: string) => `${name} ${roman.replace(/l/g, "I")}`,
  )
}

/**
 * Some part headers lose the space between the key and instrument, or
 * between the percussion name and Roman numeral. Require a complete
 * uppercase name so a fragment inside another word cannot become a part.
 */
function normalizeJoinedPartHeader(text: string): string {
  return text
    .replace(/^(\s*(?:[1-6](?:st|nd|rd|th|\.)\s*)?)(C)(FLUTE)(?!\p{L})/u, "$1$2 $3")
    .replace(/^(\s*(?:[1-6](?:st|nd|rd|th|\.)\s*)?)(B[bB♭])(CLARINET)(?!\p{L})/u, "$1$2 $3")
    .replace(/^(\s*(?:MALLET\s+)?PERCUSSION)(I{1,3})(?![\p{L}\d])/u, "$1 $2")
}

/**
 * A part header can pick up isolated OCR glyphs from the adjacent staff.
 * Require the full, numbered header and a suffix made of isolated glyphs.
 * The printed number before the name takes precedence over those glyphs.
 */
function normalizeNoisyPartHeader(text: string): string {
  return text
    .replace(/^\s*[oO]\s+([1-6]\.\s+HORN\s+in\s+F)\s+1\s*$/, "$1")
    .replace(/^\s*(?:[\da-zA-Z][\d.]?\s+){2,}(([1-5])\.\s+TRUMPET)\s+\2(?:\s+[a-z\d]){2,}\s*$/, "$1")
}

/**
 * OCR wobble: a leading "1" count prefix on an overview listing line is
 * routinely mis-read as capital "I" ("I Solo Trumpet", "I C Piccolo",
 * "I-1st Eb Alto Saxophone"). Normalise a single `I` at the start of the
 * line (when followed by a hyphen or whitespace) to `1` so the
 * COUNT_PREFIX regex strips it from `rawForEntry`, matching the digit-
 * count case ("2 Trombone", "6 Flutes"). The negative-lookahead leaves
 * legitimate Roman numerals untouched: `II`/`III` start with `I` but the
 * following character is another `I`, not a separator.
 */
const LEADING_I_COUNT_PATTERN = /^I(?=[-– \t])/

function normalizeLeadingICount(text: string): string {
  return text.replace(LEADING_I_COUNT_PATTERN, "1")
}

/**
 * Parse strong voice signals: Roman numerals, ordinal words, numeric ordinals.
 * Returns the first family that matches, in the priority order listed.
 */
function parseVoiceNumbersStrong(text: string): number[] {
  const romanNums: number[] = []
  for (const [re, val] of ROMAN_MAP) {
    re.lastIndex = 0
    if (re.test(text)) romanNums.push(val)
  }
  if (romanNums.length > 0) return romanNums

  const lower = text.toLowerCase()
  const ordinalNums: number[] = []
  for (const [word, val] of Object.entries(ORDINAL_WORD_MAP)) {
    if (lower.includes(word)) ordinalNums.push(val)
  }
  if (ordinalNums.length > 0) return ordinalNums

  const numOrdinals: number[] = []
  NUMERIC_ORDINAL_PATTERN.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = NUMERIC_ORDINAL_PATTERN.exec(text)) !== null) {
    numOrdinals.push(parseInt(m[1], 10))
  }
  return numOrdinals
}

/**
 * Bare-digit fallback, capped at 5 — higher numbers are almost certainly
 * measure/rehearsal numbers picked up by OCR from adjacent staff notation.
 */
/**
 * Drop a number that counts things: "Auxiliary Percussion: 3 Toms, Vibes,
 * Shaker" lists three toms, not voice 3. A number followed by a plural word
 * counts what the word names; a voice number stands alone or before a key.
 */
function dropCounts(text: string): string {
  return text.replace(/\b\d+\s+[a-z]{2,}s\b/gi, " ")
}

function parseBareDigits(text: string): number[] {
  return [...text.matchAll(/\d+/g)]
    .map((match) => parseInt(match[0], 10))
    .filter((n) => n >= 1 && n <= 5)
}

/**
 * Patterns for a trailing page-number marker after the instrument label,
 * e.g. "3rd Bb Clarinet - 2", "Horn (2)", "Baritone p. 2". Each pattern must
 * anchor to end-of-string so we only strip a true suffix, and capture the
 * page number in group 1. Ordered most-specific → least-specific.
 */
const PAGE_INDEX_PATTERNS: RegExp[] = [
  /\s*[-–]\s*(\d+)\s*$/,
  /\s*\(\s*(\d+)\s*\)\s*$/,
  /[\s,]*(?:pg|page|p)\.?\s*(\d+)\s*$/i,
]

/**
 * Extract a trailing page-number marker from the after-alias text. Returns
 * the 1-based page index (if found) and the text with the marker removed.
 * A bare trailing digit is NOT treated as a page marker here — those go
 * through the voice-number parser instead.
 */
function extractPageIndex(text: string): { pageIndex?: number; stripped: string } {
  for (const re of PAGE_INDEX_PATTERNS) {
    const m = text.match(re)
    if (m) {
      const n = parseInt(m[1], 10)
      if (n >= 1 && n <= 9) {
        return { pageIndex: n, stripped: text.slice(0, m.index).trim() }
      }
    }
  }
  return { stripped: text }
}

/**
 * A running header that opens with the page number: "Page 2 - Percussion - A
 * Snowy Christmas Day" (Norwegian: "Side 2"). The number is the page within
 * the part, like a trailing "- 2". Read as a bare digit before the name it
 * became voice 2, so page 2 of the percussion part was filed as another voice.
 */
const PAGE_HEADER_PREFIX = /^\s*(?:page|side|pg\.?)\s*(\d{1,2})(?!\d)\s*[-–:.,]?\s*/i

/** Take a leading "Page N" off the text before the instrument name. */
function extractPageHeader(before: string): { pageIndex?: number; stripped: string } {
  const m = PAGE_HEADER_PREFIX.exec(before)
  if (!m) return { stripped: before }
  const n = parseInt(m[1], 10)
  if (n < 1) return { stripped: before }
  return { pageIndex: n, stripped: before.slice(m[0].length) }
}

/**
 * Instruments printed in both treble-clef and bass-clef editions of the same
 * part (baritone, euphonium). Every other instrument has one fixed clef, so
 * on those a label that prints a clef ("Tuba T. C.", "Trombone in Bb Treble
 * Clef") is another edition than one that prints none, while on these a
 * missing clef only means it was not read.
 *
 * Their page headers typically contain the clef symbol directly after the
 * name (e.g. "Baritone ♩ - 2"). OCR mis-reads these glyphs: the treble clef
 * ♩ becomes "G" (it encodes the G line), the bass clef 𝄢 becomes "2." / "2:" /
 * "9:" (two dots around the F line), and the parser otherwise treats them as
 * a key or voice number. Restricting glyph detection to these instruments
 * avoids stealing valid keys from e.g. "Horn in F".
 */
const VARIABLE_CLEF_INSTRUMENTS = new Set(["baritone", "euphonium"])

/** Whether the instrument has both T.C. and B.C. editions of a part. A
 *  shared part follows the first instrument on its label ("Solo
 *  Euphonium/Trombone" comes in a T.C. and a B.C. edition like a euphonium
 *  part). */
export function hasVariableClef(name: string): boolean {
  return VARIABLE_CLEF_INSTRUMENTS.has(sharedPartNames(name)[0] ?? name)
}

/**
 * Always-bass-clef instruments whose left-column conductor-score labels are
 * printed with the bass-clef glyph directly after the name (same OCR-wobble
 * as the T.C./B.C. set above, but with no ambiguity — these instruments are
 * never engraved in treble clef). Stripping the glyph is pure noise removal;
 * it also prevents the digit-colon form ("3:", "2:") from being misread as
 * a voice number, which is the failure mode that puts "Bassoon 3:" into the
 * overview as voice 3 instead of voice 1.
 */
const BASS_CLEF_INSTRUMENTS = new Set([
  "bassoon", "contrabassoon", "trombone", "bass trombone", "tuba",
  "bass line reinforcement",
])

/**
 * Try to read a clef from an OCR-wobble glyph at the start of the after-alias
 * text of a page header. Returns the detected clef (if any) and the text with
 * the glyph removed. Only matches when the glyph stands alone, optionally
 * followed by a page-number marker like "- 2" or whitespace + single digit —
 * the shape that rules out a legitimate key reading.
 *
 * OCR output by glyph:
 * - Treble ♩: wraps around the G line, so it reads as "G" or (shape alone) "6"
 * - Bass 𝄢: two dots flanking the F line, so it reads as "F", "2.", "2:",
 *   "9:" (spiral mistaken for a 9), just "9" when punctuation is missing
 *   entirely, or a bare ":" / ";" when only the dots survive. Bare "2" is
 *   ambiguous with voice number and is NOT handled here.
 *
 * `restrictTo` confines which clef-type patterns are considered. Used for
 * BASS_CLEF_INSTRUMENTS where a stray "G" must not steal a treble-clef
 * reading on an instrument that is never engraved in treble.
 */
function extractClefGlyph(
  text: string,
  restrictTo?: "bass" | "treble",
): { clef?: Clef; stripped: string; pageIndex?: number; fromTail?: boolean } {
  const trimmed = text.trim()
  if (trimmed.length === 0) return { stripped: trimmed }

  // The trailing-page tail captures the page digit (group 1) when present so
  // the caller can recover it. Without this, "Baritone G 2" would parse as
  // clef=treble with the "2" silently consumed, and voice-dedupe would treat
  // page 1 and page 2 as the same physical page.
  const pagePart = "\\s*(?:(?:[-–]\\s*)?(\\d))?\\s*$"
  const patterns: Array<[RegExp, Clef]> = [
    [new RegExp(`^(?:G|6)${pagePart}`), "treble"],
    [new RegExp(`^F${pagePart}`), "bass"],
    [new RegExp(`^(?:\\d+[.:]|\\?[.:])${pagePart}`), "bass"],
    // Bare colon/semicolon: the glyph's two dots alone, with the spiral
    // lost entirely ("Baritone :" on A Christmas Suite's B.C. part).
    [new RegExp(`^[:;]${pagePart}`), "bass"],
    // Bare 9 with no trailing punctuation — only disambiguated from a voice
    // number by being ≥ 6 (voices never reach that count for baritone/euphonium).
    [new RegExp(`^9${pagePart}`), "bass"],
  ]

  for (const [re, clef] of patterns) {
    if (restrictTo && clef !== restrictTo) continue
    const m = trimmed.match(re)
    if (m) {
      const stripped = trimmed.slice(m[0].length).trim()
      const digit = m[1]
      const n = digit ? parseInt(digit, 10) : NaN
      const pageIndex = Number.isFinite(n) && n >= 1 && n <= 9 ? n : undefined
      return { clef, stripped, ...(pageIndex !== undefined ? { pageIndex } : {}) }
    }
  }

  // Tail-anchored bass-clef-glyph strip for always-bass-clef instruments.
  // Conductor-score lines like "Trombone l 2:" come back from OCR with the
  // voice number mis-read as "l" (lowercase L) and the bass clef appearing
  // as "2:" at the end. The start-anchored patterns can't reach the glyph
  // through the "l" noise; this tail-anchored variant strips just the
  // trailing digit+punctuation so voice parsing sees the leftover ("l" →
  // no digits → default voice 1). What is left in front of the glyph is
  // still the label, so a real digit there ("Trombone 2 2:") is the voice:
  // `fromTail` tells the caller to keep reading bare digits.
  if (restrictTo === "bass") {
    const tail = trimmed.match(/(?:^|\s)(\d+[.:])\s*$/)
    if (tail && tail.index !== undefined) {
      const before = trimmed.slice(0, tail.index).trim()
      return { clef: "bass", stripped: before, fromTail: true }
    }
  }

  return { stripped: trimmed }
}

/**
 * Known musical transposition keys, matched case-insensitively.
 * Canonical forms use standard notation (Bb, Eb, etc.).
 *
 * `bh`/`eh`/`ah` are OCR-wobble aliases — PaddleOCR routinely misreads the
 * lowercase `b` of a flat key as `h` (similar glyphs). These forms don't exist
 * in real score notation, so treating them as the corresponding flat is safe.
 */
const KEY_PATTERNS: { canonical: string; aliases: string[] }[] = [
  { canonical: "Bb", aliases: ["bb", "bh", "b♭", "b-flat", "b flat"] },
  { canonical: "Eb", aliases: ["eb", "eh", "e♭", "e-flat", "e flat"] },
  { canonical: "Ab", aliases: ["ab", "ah", "a♭", "a-flat", "a flat"] },
  { canonical: "Db", aliases: ["db", "dh", "d♭", "d-flat", "d flat"] },
  { canonical: "F", aliases: ["f"] },
  { canonical: "C", aliases: ["c"] },
  { canonical: "G", aliases: ["g"] },
  { canonical: "D", aliases: ["d"] },
]

/**
 * Pull the embedded transposition key out of an alias whose first token is a
 * single-pitch key designator (e.g. "f horn"). The matcher consumes the
 * whole alias, so a "1st F Horn" header leaves nothing for `extractKey` /
 * `findKeyInText` to look at — the F is already inside the alias. Without
 * this, two voices of the same instrument in different keys (F horn vs Eb
 * horn) collapse into the same slot in voice-dedupe.
 */
function keyFromAlias(alias: string): string {
  // Dropped-flat OCR on a brass-band bass: "B Bass" / "E Bass" are misreads of
  // "Bb Bass" / "Eb Bass" (no B♮/E♮ bass exists in the idiom).
  const bassMisread = alias.toLowerCase().match(/^([be])\s+bass$/)
  if (bassMisread) return bassMisread[1] === "b" ? "Bb" : "Eb"
  // "BBb Bass" (contrabass tuba in B-flat), with any form of the flat.
  if (/^bb[b♭h]\s+bass$/.test(alias.toLowerCase())) return "Bb"
  // Dutch "Bas Eb" / "Bas Bb" print the key after the name.
  const dutchBass = alias.toLowerCase().match(/^bas\s+([be])[b♭h]$/)
  if (dutchBass) return dutchBass[1] === "b" ? "Bb" : "Eb"
  // OCR drops the space in "F HORN 3 & 4" (A Home Alone Christmas, 2026-11-16).
  if (alias.toLowerCase() === "fhorn") return "F"

  const head = alias.toLowerCase().match(/^([a-z][b♭#]?)\s+/)
  if (!head) return ""
  const candidate = head[1]
  for (const { canonical, aliases } of KEY_PATTERNS) {
    if (aliases.includes(candidate)) return canonical
  }
  return ""
}

/**
 * Extract clef from inline symbol tokens like [bass-clef], [treble-clef],
 * or text forms "(Bass Clef)", "(Treble Clef)", "(B.C.)", "(T.C.)", a bare
 * "Treble Clef" / "Bass Clef", and bare "B.C." / "T.C." abbreviations.
 *
 * Returns `fromParen` so callers can distinguish a parenthetical
 * disambiguator (which also signals that trailing bare digits on overview
 * lines are copy counts / OCR noise rather than voice numbers) from other
 * clef sources.
 */
function extractClef(text: string): { clef: Clef | undefined; fromParen: boolean } {
  CLEF_TOKEN_PATTERN.lastIndex = 0
  const tokenMatch = CLEF_TOKEN_PATTERN.exec(text)
  if (tokenMatch) return { clef: tokenMatch[1].toLowerCase() as Clef, fromParen: false }

  const parenMatch = PAREN_CLEF_PATTERN.exec(text)
  if (parenMatch) {
    const fullWord = parenMatch[1]?.toLowerCase()
    if (fullWord === "bass" || fullWord === "treble") {
      return { clef: fullWord as Clef, fromParen: true }
    }
    const abbrev = parenMatch[2]?.toLowerCase()
    if (abbrev === "b") return { clef: "bass", fromParen: true }
    if (abbrev === "t") return { clef: "treble", fromParen: true }
  }

  const wordMatch = BARE_CLEF_WORD_PATTERN.exec(text)
  if (wordMatch) return { clef: wordMatch[1].toLowerCase() as Clef, fromParen: false }

  const bareMatch = BARE_CLEF_PATTERN.exec(text)
  if (bareMatch) {
    const letter = bareMatch[1].toLowerCase()
    return { clef: letter === "b" ? "bass" : "treble", fromParen: false }
  }

  return { clef: undefined, fromParen: false }
}

/**
 * Extract a transposition key from text following the instrument alias.
 * Handles forms like "in Bb", "Bb", "in B♭", "B-flat", and "[key:Bb]" tokens.
 * Returns the canonical key and the remaining text with the key removed.
 */
function extractKey(after: string): { key: string; remaining: string } {
  const trimmed = after.trim()

  // Try [key:X] token first (from Vision OCR)
  KEY_TOKEN_PATTERN.lastIndex = 0
  const tokenMatch = KEY_TOKEN_PATTERN.exec(trimmed)
  if (tokenMatch) {
    const tokenKey = tokenMatch[1]
    // Normalize to canonical form
    const normalized = tokenKey.charAt(0).toUpperCase() + tokenKey.slice(1)
    const matched = KEY_PATTERNS.find((kp) => kp.canonical === normalized)
    const canonical = matched ? matched.canonical : normalized
    const remaining = trimmed.slice(0, tokenMatch.index) + trimmed.slice(tokenMatch.index + tokenMatch[0].length)
    return { key: canonical, remaining: remaining.trim() }
  }

  // Try "in <key>" first (e.g. "in Bb", "in B♭")
  const inMatch = trimmed.match(/^in\s+/i)
  const keyText = inMatch ? trimmed.slice(inMatch[0].length) : trimmed

  for (const { canonical, aliases } of KEY_PATTERNS) {
    for (const alias of aliases) {
      const lower = keyText.toLowerCase()
      if (!lower.startsWith(alias)) continue
      // Ensure the alias is followed by a word boundary (space, digit, comma, end)
      const charAfter = keyText[alias.length]
      if (charAfter !== undefined && /[a-z]/i.test(charAfter)) continue
      const consumed = inMatch ? inMatch[0].length + alias.length : alias.length
      const remaining = after.slice(consumed)
      return { key: canonical, remaining }
    }
  }

  return { key: "", remaining: after }
}

/**
 * A key printed after the voice number: "2 in F", "2 i Bb", "III Eb".
 * Returns the key and the voice text in front of it. Without "in"/"i" only a
 * flat key counts: a bare letter there is often a clef glyph read as text
 * (the bass clef reads as "F", the treble clef as "G").
 */
function readKeyAfterVoice(after: string): { key: string; voice: string } | undefined {
  const m = after.trim().match(/^(\d{1,2}|i{1,3}|iv)\s+(in\s+|i\s+)?([a-g](?:b|♭|h)?)$/i)
  if (!m) return undefined
  const token = m[3].toLowerCase()
  if (!m[2] && token.length < 2) return undefined
  const found = KEY_PATTERNS.find(({ aliases }) => aliases.includes(token))
  return found ? { key: found.canonical, voice: m[1] } : undefined
}

/**
 * Brass-band / flex arrangements print a page-level transposition line under
 * the instrument name: "Part 1 in Bb", "Part 7a in C", "Super Part in F".
 * The key on this line is the part's transposition and is frequently the ONLY
 * place it appears — the instrument-name line above it ("Clarinet 1/Repiano
 * Cornet (B.B.)") often carries no key of its own. Per-line alias matching
 * never associates this separate line with the instrument entry, so without
 * capturing it here two genuinely different transpositions of the same part
 * ("Part 1 in Bb" vs "Part 1 in Eb") collapse into one (name, key, voice)
 * slot and the dedupe stages drop one as a false duplicate.
 *
 * Other flex arrangements print "3 in C" alone, over the label.
 *
 * Scans for a line matching either and returns the canonical key,
 * or "" when no such line is present. The leading `\bpart\b` boundary keeps
 * it from firing inside unrelated words ("Departure in C").
 */
export function findPartTranspositionKey(lines: readonly string[]): string {
  for (const line of lines) {
    const flexKey = flexPartLineKey(line)
    if (flexKey) return flexKey
    const m = /\bpart\b.*?\bin\b/i.exec(line)
    if (!m) continue
    const { key } = extractKey(line.slice(m.index + m[0].length))
    if (key) return key
  }
  return ""
}

/**
 * Search for a transposition key anywhere in text (word-boundary match).
 * Used for overview listings where the key precedes the instrument alias.
 */
function findKeyInText(text: string): { key: string; remaining: string } {
  const lower = text.toLowerCase()
  for (const { canonical, aliases } of KEY_PATTERNS) {
    for (const alias of aliases) {
      const pos = lower.indexOf(alias)
      if (pos === -1) continue
      // Word boundary: char before must not be a letter
      if (pos > 0 && /[a-z]/i.test(lower[pos - 1])) continue
      const afterPos = pos + alias.length
      if (afterPos < lower.length && /[a-z]/i.test(lower[afterPos])) continue
      const remaining = (text.slice(0, pos) + text.slice(afterPos)).trim()
      return { key: canonical, remaining }
    }
  }
  return { key: "", remaining: text }
}

/** Strip all inline symbol tokens from text for plain-text processing. */
export function stripSymbolTokens(text: string): string {
  return text.replace(/\[[\w:-]+\]/g, "").replace(/\s{2,}/g, " ").trim()
}

function expandParts(raw: string, canonical: string, alias: string): InstrumentEntry[] {
  // Extract clef from the full raw line (before stripping tokens)
  let { clef, fromParen: clefFromParen } = extractClef(raw)

  // Strip symbol tokens for text-based matching
  const stripped = stripSymbolTokens(raw)
  const lower = stripped.toLowerCase()
  const idx = lower.indexOf(alias.toLowerCase())
  const { pageIndex: headerPageIndex, stripped: before } = extractPageHeader(
    idx >= 0 ? stripped.slice(0, idx) : "",
  )
  let after = idx >= 0 ? stripped.slice(idx + alias.length) : ""

  // Handle English plurals: skip trailing 's' after the alias
  if (/^s(?![a-z])/i.test(after)) {
    after = after.slice(1)
  }

  // Strip (opt.) and any clef-parenthetical so voice parsing only sees
  // true voice content. A bare "Treble Clef" / "Bass Clef" and a bare
  // B.C. / T.C. are also stripped when present.
  let afterClean = after
    .replace(OPT_PATTERN, "")
    .replace(PAREN_CLEF_PATTERN, "")
    .replace(BARE_CLEF_WORD_PATTERN, "")
    .replace(BARE_CLEF_PATTERN, "")
    .trim()

  // For T.C./B.C.-variant instruments (baritone, euphonium), a standalone
  // glyph like "G" or "2." between the name and the page number is the
  // clef symbol mis-read by OCR — not a key or voice number. Pull it out
  // so the rest of the line parses as "name + page".
  let glyphPageIndex: number | undefined
  if (!clef && hasVariableClef(canonical)) {
    // "Euphonium (Baritone) TC / p. 3": a bare capital TC / BC with no
    // periods. Only on these instruments, where the two editions are the
    // whole point of the label; elsewhere "BC"/"TC" can be anything.
    const bareCapital = BARE_CAPITAL_CLEF_PATTERN.exec(afterClean)
    if (bareCapital) {
      clef = bareCapital[1] === "B" ? "bass" : "treble"
      afterClean = (afterClean.slice(0, bareCapital.index) + afterClean.slice(bareCapital.index + bareCapital[0].length)).trim()
    }
  }
  if (!clef && hasVariableClef(canonical)) {
    const result = extractClefGlyph(afterClean)
    if (result.clef) {
      clef = result.clef
      clefFromParen = true
      afterClean = result.stripped
      glyphPageIndex = result.pageIndex
    }
  } else if (!clef && BASS_CLEF_INSTRUMENTS.has(canonical)) {
    // Always-bass-clef instruments: strip the bass-clef glyph noise
    // (`3:`, `2.`, trailing `F`/`9`) so it doesn't get parsed as a voice
    // number. Restricted to bass patterns — a stray `G` must not flip
    // a bassoon to treble.
    const result = extractClefGlyph(afterClean, "bass")
    if (result.clef === "bass") {
      clef = "bass"
      clefFromParen = !result.fromTail
      afterClean = result.stripped
      glyphPageIndex = result.pageIndex
    }
  }

  // An instrument with one fixed clef is read in it unless the label says
  // otherwise, so naming that clef tells two labels apart from nothing:
  // "Trombone 2:" (bass-clef glyph), "Tuba B.C." and "Tuba" are one part,
  // "Tuba T. C." is another. Keep only a clef that differs from the normal
  // one, so every consumer (voice rows, dedupe, the overview merge) can read
  // a clef on a fixed-clef instrument as "another edition".
  if (clef === "bass" && BASS_CLEF_INSTRUMENTS.has(canonical)) clef = undefined

  // Combined percussion parts print a voice range after the name
  // ("Percussion 1 - 2" = one part covering voices 1 and 2). For other
  // instruments a trailing "- N" is a page marker ("3rd Bb Clarinet - 2"),
  // but percussion is routinely published combined and multi-page markers
  // on percussion headers are rare — read the range as voices, not as
  // page N. Restricted to percussion so the page-index rule keeps working
  // everywhere else.
  let voiceRange: number[] | undefined
  if (canonical === "percussion") {
    const rangeMatch = afterClean.match(/^([1-4])\s*[-–]\s*([1-4])\s*$/)
    if (rangeMatch) {
      const lo = parseInt(rangeMatch[1], 10)
      const hi = parseInt(rangeMatch[2], 10)
      if (lo < hi) {
        voiceRange = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
        afterClean = ""
      }
    }
  }

  // Pull a trailing page-number marker ("- 2", "(2)", "p. 2") off the
  // after-alias text before key/voice parsing so it doesn't pollute either
  // signal. The page index travels separately on each entry so downstream
  // dedupe can tell physically-different pages of the same voice apart.
  // Fall back to the clef-glyph's captured page digit when the glyph
  // stripper already consumed the bare-digit suffix (e.g. "Baritone G 2").
  const { pageIndex: extractedPageIndex, stripped: afterForParse } = extractPageIndex(afterClean)
  const pageIndex = extractedPageIndex ?? glyphPageIndex ?? headerPageIndex
  afterClean = afterForParse

  // Also check for [key:X] tokens in the original raw line
  const { key: tokenKey } = extractKey(raw)
  // Extract key from text after alias
  const { key: afterKey, remaining: afterKeyRemaining } = extractKey(afterClean)
  let key = tokenKey || afterKey
  let afterRemaining = afterKeyRemaining

  // Key after the voice number: "Horn 2 in F", "Klarinett 2 i Bb",
  // "Horn III Eb". `extractKey` only reads a key right after the name.
  if (!key) {
    const trailing = readKeyAfterVoice(afterRemaining)
    if (trailing) {
      key = trailing.key
      afterRemaining = trailing.voice
    }
  }

  // Strip leading copy-count from before-text and try key extraction there
  const beforeStripped = before.trim().replace(COUNT_PREFIX, "")
  let beforeForVoice = beforeStripped
  if (!key && beforeStripped) {
    const found = findKeyInText(beforeStripped)
    key = found.key
    beforeForVoice = found.remaining
  }

  // Last-resort: the alias itself embeds the key (e.g. "f horn"). When the
  // alias swallows the F, neither `extractKey` (anchored at position 0 of
  // raw / after) nor `findKeyInText` (scans before-text) sees it.
  if (!key) {
    const aliasKey = keyFromAlias(alias)
    if (aliasKey) key = aliasKey
  }

  // Dropped flat in front of the name: OCR reads "B♭ Tuba" as "B Tuba" and
  // "E♭ BARITONE SAXOPHONE" as "E BARITONE SAXOPHONE" ("2nd B TRUMPET",
  // "B TROMBONE Treble Clef"). A lone capital B or E right before the name is
  // the flat: no band part is in B or E natural, and a natural key is printed
  // after the name ("Horn in E"), which this leaves alone. Without it a
  // "B Tuba T. C." page had no key and was folded into the plain Tuba part.
  if (!key) {
    const dropped = DROPPED_FLAT_PREFIX.exec(beforeForVoice)
    if (dropped) {
      key = dropped[1] === "B" ? "Bb" : "Eb"
      beforeForVoice = beforeForVoice.slice(0, dropped.index).trim()
    }
  }

  // Look for strong voice signals (Roman, ordinal words, numeric ordinals)
  // on both sides of the alias. An ordinal prefix like "1st" in front of the
  // alias must win over a trailing page-number digit like "- 2" after it.
  const dotOrdinals = parseDotOrdinals(beforeForVoice, alias)
  // A number and a dot that is no ordinal of the name is a row's or a song's.
  if (dotOrdinals.length === 0) beforeForVoice = beforeForVoice.replace(/^\d+\.\s*/, "")
  const strongBefore = dotOrdinals.length > 0 ? dotOrdinals : parseVoiceNumbersStrong(beforeForVoice)
  const strongAfter = parseVoiceNumbersStrong(afterRemaining)

  // When the clef came from a parenthetical disambiguator (e.g. "(B.C.)"),
  // treat trailing bare digits as copy-count / OCR noise rather than voice
  // numbers. Roman numerals and ordinal words still resolve to a voice.
  const allowBareDigits = !clefFromParen

  let nums: number[]
  if (voiceRange) {
    nums = voiceRange
  } else if (strongBefore.length > 0 || strongAfter.length > 0) {
    nums = [...new Set([...strongBefore, ...strongAfter])].sort((a, b) => a - b)
  } else if (allowBareDigits) {
    const afterBare = parseBareDigits(dropCounts(afterRemaining))
    nums = afterBare.length > 0 ? afterBare : parseBareDigits(beforeForVoice)
  } else {
    nums = []
  }

  // Strip the overview copy-count prefix from the preserved raw string so
  // "6-1st & 2nd Flutes" surfaces as "1st & 2nd Flutes" in the UI. The "6-"
  // indicates how many copies are printed, not a voice number.
  //
  // On multi-column instrumentation lists, OCR merges bleed-through or
  // adjacent-column garbage into the same box as the label ("ugeathain
  // HEARet  3-1st Flute") — when a copy-count marker sits mid-line BEFORE
  // the matched alias, everything ahead of it is that garbage, so the label
  // starts at the marker. The alias-after-marker condition keeps genuine
  // voice suffixes intact: "Trombone 1 - 2" has its alias before the digits
  // and is never truncated.
  let rawStart = 0
  const rawAliasIdx = raw.toLowerCase().indexOf(alias.toLowerCase())
  if (rawAliasIdx > 0) {
    const midlineCount = new RegExp(`\\s(\\d+(?!${ORDINAL_SUFFIX}\\b)\\s*[-–])`, "gi")
    let cm: RegExpExecArray | null
    while ((cm = midlineCount.exec(raw)) !== null) {
      const markerIdx = cm.index + 1
      if (markerIdx < rawAliasIdx) rawStart = markerIdx
    }
  }
  const rawForEntry = raw.slice(rawStart).replace(COUNT_PREFIX, "").trim()

  const extras = {
    ...(clef ? { clef } : {}),
    ...(pageIndex !== undefined ? { pageIndex } : {}),
  }

  if (JUNIOR_PATTERN.test(stripped)) {
    return [{ name: canonical, key, voice: JUNIOR_VOICE, raw: rawForEntry, ...extras }]
  }

  // A label without a voice number that says "Solo" is the solo part. A
  // number wins over "Solo": "Solo/1st Cornet" and "II Solo Cornet" are
  // numbered parts that only mention the solo.
  if (nums.length === 0) {
    const voice = SOLO_PATTERN.test(stripped) ? SOLO_VOICE : 1
    return [{ name: canonical, key, voice, raw: rawForEntry, ...extras }]
  }

  return nums.map((n) => ({ name: canonical, key, voice: n, raw: rawForEntry, ...extras }))
}

/**
 * A line that opens with a digit-then-hyphen-then-digit looks like a
 * separate overview listing entry from a parallel column ("1-1st Trombone",
 * "4-2nd Bb Clarinet"). On a multi-column back-cover instrumentation list
 * the OCR's linearize-by-y order sandwiches these between the umbrella and
 * tail of an unclosed parenthetical from a different column; we use this
 * pattern to stop a parenthetical merge early so the column entries survive
 * as their own matches.
 */
const COLUMN_LISTING_PREFIX = /^\d+\s*[-–]\s*\d/

/**
 * Split a wrapped paren tail that OCR merged with the next column's entry:
 * "Bass Drum, Hi-Hat Cymbal) 2 Tuba in Bb Treble Clef" is the end of
 * "3 Percussion I (Snare Drum," plus the listing "2 Tuba in Bb Treble Clef"
 * printed beside it. Returns the text up to and including the last ")" and
 * the entry after it, or no tail when what follows is not a counted entry.
 */
function splitParenTail(line: string): { head: string; tail?: string } {
  const close = line.lastIndexOf(")")
  if (close < 0) return { head: line }
  const rest = line.slice(close + 1).trim()
  const counted = rest.match(/^\d+\s+(?:[A-Ga-g][b#]?\s+)?(.*)$/)
  if (!counted || !startsWithInstrumentAlias(counted[1])) return { head: line }
  return { head: line.slice(0, close + 1), tail: rest }
}

/** True when the line opens with an instrument alias ("Trombone Bb (TC)"). */
function startsWithInstrumentAlias(line: string): boolean {
  const lower = line.trim().toLowerCase()
  return ALL_ALIASES.some(({ alias }) => {
    const aliasLower = alias.toLowerCase()
    if (!lower.startsWith(aliasLower)) return false
    if (!WHOLE_WORD_ALIASES.has(aliasLower)) return true
    const charAfter = lower[aliasLower.length]
    return charAfter === undefined || !/[a-zæøå]/i.test(charAfter)
  })
}

/**
 * Line positions on the page, parallel to the `lines` given to
 * `matchInstruments`. Entries can be undefined (Vision lines, old results).
 */
export interface LineGeometry {
  centerX: Array<number | undefined>
  centerY: Array<number | undefined>
  heights: Array<number | undefined>
}

/** Rough glyph width as a share of the OCR box height (measured on Paddle
 *  boxes of printed instrumentation lists: 0.37 to 0.44). */
const CHAR_WIDTH_PER_HEIGHT = 0.4

/** Left edges further apart than this many line heights sit in different
 *  columns. Wrapped continuation lines are indented about one line height;
 *  side-by-side columns are 10+ line heights apart. */
const COLUMN_GAP_HEIGHTS = 5

/** A wrapped line sits right below the line it continues (about 1.2 line
 *  heights apart on printed lists). Further down is the next entry, e.g. the
 *  next staff label on a score after an OCR-garbled "Clarinet in B I (p". */
const WRAP_GAP_HEIGHTS = 2

interface WrapLayout {
  /** Lines `a` and `b` are in the same column. */
  sameColumn(a: number, b: number): boolean
  /** Line `b` is close enough below line `a` to be its wrapped tail. */
  closeBelow(a: number, b: number): boolean
  /** Where line `b` sits against line `a` as the next line of one label
   *  block: right under it in its column, in its column but further down,
   *  in another column, or not known (no geometry for one of them). */
  stacked(a: number, b: number): "under" | "apart" | "other-column" | "unknown"
  /** Another line is printed between line `a` and line `b` below it, over or
   *  under line `b`. */
  textBetween(a: number, b: number): boolean
  /** Lines `a` and `b` are printed in about the same size (true when a
   *  height is not known). The lines of one label are; a title is taller. */
  sameSize(a: number, b: number): boolean
}

/** The lines of one label block differ at most this much in height. Measured
 *  on printed labels: up to 1.4. A title above or beside a label is 2 to 4
 *  times taller. */
const LABEL_BLOCK_HEIGHT_RATIO = 1.75

/** Lines of one label block sit at most this many line heights apart. The
 *  lines of a printed block are 1.1 to 1.5 heights apart. Staff labels on a
 *  score are 3.5 or more apart (measured on a small-print score in
 *  production), the captions in the music further still. */
const LABEL_BLOCK_GAP_HEIGHTS = 2.5

/**
 * Build the layout tests from line geometry. OCR only gives the line's
 * center, so the left edge is estimated from the text length: columns are
 * left-aligned, and a long line and a short line in one column have very
 * different centers. Lines without `centerX` pass both tests, which keeps
 * the old y-order-only behavior: they are Vision lines, whose `centerY` is
 * a synthetic even spread when no Paddle line matched.
 */
function wrapLayout(lines: string[], geometry: LineGeometry | undefined): WrapLayout {
  if (!geometry) return { sameColumn: () => true, closeBelow: () => true, stacked: () => "unknown", textBetween: () => false, sameSize: () => true }
  const left = lines.map((text, i) => {
    const x = geometry.centerX[i]
    const h = geometry.heights[i]
    if (x === undefined || h === undefined) return undefined
    // Vision symbol tokens ("[bass-clef]") take no width on the page.
    const chars = stripSymbolTokens(text).trim().length
    return x - (chars * h * CHAR_WIDTH_PER_HEIGHT) / 2
  })
  const height = (a: number, b: number) =>
    Math.max(geometry.heights[a] ?? 0, geometry.heights[b] ?? 0)
  const sameSize = (a: number, b: number) => {
    const ha = geometry.heights[a]
    const hb = geometry.heights[b]
    if (!ha || !hb) return true
    return Math.max(ha, hb) / Math.min(ha, hb) <= LABEL_BLOCK_HEIGHT_RATIO
  }
  return {
    sameSize,
    sameColumn(a, b) {
      const la = left[a]
      const lb = left[b]
      if (la === undefined || lb === undefined) return true
      return Math.abs(la - lb) <= COLUMN_GAP_HEIGHTS * height(a, b)
    },
    closeBelow(a, b) {
      if (geometry.centerX[a] === undefined || geometry.centerX[b] === undefined) return true
      const ya = geometry.centerY[a]
      const yb = geometry.centerY[b]
      if (ya === undefined || yb === undefined) return true
      return yb - ya <= WRAP_GAP_HEIGHTS * height(a, b)
    },
    textBetween(a, b) {
      const lb = left[b]
      const xb = geometry.centerX[b]
      const ya = geometry.centerY[a]
      const yb = geometry.centerY[b]
      if (lb === undefined || xb === undefined || ya === undefined || yb === undefined) return false
      const rightB = 2 * xb - lb
      // Clear of both rows: a line on the same row is beside the label.
      const clear = height(a, b) / 2
      return lines.some((_, k) => {
        const lk = left[k]
        const xk = geometry.centerX[k]
        const yk = geometry.centerY[k]
        if (k === a || k === b || lk === undefined || xk === undefined || yk === undefined) return false
        if (yk - ya < clear || yb - yk < clear) return false
        return lk < rightB && 2 * xk - lk > lb
      })
    },
    stacked(a, b) {
      const la = left[a]
      const lb = left[b]
      const ya = geometry.centerY[a]
      const yb = geometry.centerY[b]
      if (la === undefined || lb === undefined || ya === undefined || yb === undefined) return "unknown"
      if (Math.abs(la - lb) > COLUMN_GAP_HEIGHTS * height(a, b)) return "other-column"
      if (!sameSize(a, b)) return "apart"
      return yb - ya <= LABEL_BLOCK_GAP_HEIGHTS * height(a, b) ? "under" : "apart"
    },
  }
}

/**
 * Group an overview line with the wrapped continuation of an unclosed
 * parenthetical that runs onto the next line(s). An OCR'd line like
 * "3 Percussion I (snare drum, bass" carries its tail on the next line
 * ("drum, suspended cymbals, bell tree)"); merging them lets alias matching
 * see the full umbrella+detail pair as one logical entry instead of two
 * fragments that each match a sub-instrument independently.
 *
 * Two merge shapes are handled:
 *  - Forward: the line opens a paren that this line doesn't close — absorb
 *    following lines until the paren balances.
 *  - Lookback: the line is balanced but the next line starts with `(`. That
 *    next line is a parenthetical detail of the current entry (e.g.
 *    "Percussion I" / "(Snare Drum, Bass Drum, ...)") — absorb it (and its
 *    continuations). A bracketed ordinal in front of a name ("(1st) Bb
 *    Trumpet" under "Soprano Saxophone") is a label of its own, not a detail.
 *
 * The merge bails out when the next line looks like a parallel-column
 * overview entry (count-prefix), so an interleaved "4-1st Bb Clarinet"
 * doesn't get swallowed by the Percussion umbrella above it.
 *
 * With line geometry (`layout`), lines from other columns are stepped over
 * instead: on a three-column list sorted by y, the wrapped tail of
 * "4 Percussion II (Suspended" sits between "4 Horn in F" and "8 C Flute"
 * from the columns beside it. Stepped-over lines stay unconsumed and are
 * matched on their own. The merge also stops at a same-column line that is
 * too far below the last merged line to be its wrapped tail.
 *
 * The returned array is parallel to `lines`. Each entry holds the merged
 * text and the original line indices it spans; continuation lines have empty
 * text so the matching loop skips them. Indices in `span` get added to
 * `matchedIndices` together so the title-detection pass in `parse()` excludes
 * the continuation lines too.
 */
function groupParentheticalContinuations(
  lines: string[],
  layout: WrapLayout,
): Array<{ text: string; span: number[] }> {
  const groups: Array<{ text: string; span: number[] }> = []
  const consumed = new Set<number>()
  // Entries split off the end of an absorbed continuation line (see
  // `splitParenTail`), matched on their own at that line's index.
  const tails = new Map<number, string>()
  for (let i = 0; i < lines.length; i++) {
    if (consumed.has(i)) {
      groups.push({ text: tails.get(i) ?? "", span: [i] })
      continue
    }

    let merged = lines[i]
    const span = [i]
    // A metronome mark's bracket ("Easy Three (= 62") is no list detail: left
    // open by OCR, it would take in the rest of the page.
    // A cropped rights credit can end with "(ASC" and swallow the part below.
    const opening = lines[i]
      .replace(/\(\s*[=+]/g, "")
      .replace(/\(\s*(?:ASC(?:AP?)?|BMI|PRS)\s*$/i, "")
    let balance =
      (opening.match(/\(/g) ?? []).length -
      (lines[i].match(/\)/g) ?? []).length
    // Next line in this line's column that no earlier group took.
    const nextInColumn = (from: number): number => {
      let k = from
      while (k < lines.length && (consumed.has(k) || !layout.sameColumn(i, k))) k++
      return k
    }
    let j = nextInColumn(i + 1)

    // Lookback: balanced line followed by a paren-led line — fold the
    // paren-led line into this umbrella.
    if (
      balance === 0 &&
      j < lines.length &&
      /^\s*\(/.test(lines[j]) &&
      !(BRACKET_ORDINAL.test(lines[j]) && findAliasHits(lines[j].toLowerCase()).length > 0) &&
      !COLUMN_LISTING_PREFIX.test(lines[j]) &&
      layout.closeBelow(i, j)
    ) {
      merged += " " + lines[j]
      balance +=
        (lines[j].match(/\(/g) ?? []).length -
        (lines[j].match(/\)/g) ?? []).length
      consumed.add(j)
      span.push(j)
      j = nextInColumn(j + 1)
    }

    // Forward: absorb continuation lines while a paren is still open.
    while (j < lines.length && balance > 0) {
      if (COLUMN_LISTING_PREFIX.test(lines[j])) break
      if (!layout.closeBelow(span[span.length - 1], j)) break
      const { head, tail } = splitParenTail(lines[j])
      merged += " " + head
      balance +=
        (head.match(/\(/g) ?? []).length -
        (head.match(/\)/g) ?? []).length
      if (tail) tails.set(j, tail)
      consumed.add(j)
      span.push(j)
      j = nextInColumn(j + 1)
    }

    // Slash-wrapped doubling label: "Solo Euphonium/" with "Trombone Bb (TC)"
    // on the next row. OCR sorts lines by y, so a title printed beside the
    // label can land between the two halves; look past one line for the tail.
    // Without the join the halves match as two instruments, and the clef and
    // key on the tail never reach the head entry.
    if (/\/\s*$/.test(merged)) {
      for (let k = j; k < Math.min(j + 2, lines.length); k++) {
        if (consumed.has(k) || !layout.sameColumn(i, k) || !startsWithInstrumentAlias(lines[k])) continue
        merged = merged.replace(/\s+$/, "") + lines[k]
        consumed.add(k)
        span.push(k)
        break
      }
    }

    groups.push({ text: merged, span })
  }
  return groups
}

// ---------------------------------------------------------------------------
// Shared parts: a label that names several instruments
// ---------------------------------------------------------------------------

/** A shared label names at most this many instruments. More is a list. */
const MAX_SHARED_NAMES = 4

/** A stacked label block starts in the top part of the page (share of the
 *  page height). Further down the names are staff captions or a list. */
const LABEL_BLOCK_TOP = 0.3

/** For lines without boxes: lines of one label block are at most this share
 *  of the page height apart (printed blocks: about 0.015 per line). */
const LABEL_BLOCK_GAP_PAGE = 0.04

/** A part page can name this many other instruments below its stacked label
 *  (a cue) and still be read as a shared part. An instrument list or a score
 *  names many more. */
const MAX_NAMES_BESIDE_LABEL = 1

/** Percussion part names that list their equipment after them. */
const PERCUSSION_UMBRELLA_NAMES = new Set(["percussion", "mallet percussion"])

const isPercussionName = (name: string) => getInstrumentGroup(name) === "slagverk"

interface AliasHit {
  canonical: string
  alias: string
  pos: number
  end: number
}

/**
 * Every instrument alias in a lowercased line, in reading order. Where two
 * aliases overlap the longer one wins ("bass clarinet" over "clarinet"), the
 * same priority the one-alias-per-line match uses.
 */
function findAliasHits(view: string): AliasHit[] {
  const hits: AliasHit[] = []
  for (const { canonical, alias } of ALL_ALIASES) {
    const aliasLower = alias.toLowerCase()
    for (let pos = view.indexOf(aliasLower); pos !== -1; pos = view.indexOf(aliasLower, pos + 1)) {
      const end = pos + aliasLower.length
      if (pos > 0 && /[a-z]/i.test(view[pos - 1])) continue
      if (WHOLE_WORD_ALIASES.has(aliasLower)) {
        const charAfter = view[end]
        if (charAfter !== undefined && /[a-zæøå]/i.test(charAfter)) continue
      }
      if (hits.some((h) => pos < h.end && end > h.pos)) continue
      hits.push({ canonical, alias, pos, end })
    }
  }
  return hits.sort((a, b) => a.pos - b.pos)
}

/** What may stand next to the sign between two names of a shared label: a
 *  key, a clef, a voice number, "(opt.)", brackets and dots. */
const JOINER_DETAIL =
  /(?:in\s+)?\b[a-g](?:b|♭|#)?(?![a-zæøå])|\b[tb]\.?\s?c\.?(?![a-zæøå])|\b(?:treble|bass)\s+clef\b|\b\d+(?:st|nd|rd|th)?(?![a-zæøå])|\b(?:i{1,3}|iv)(?![a-zæøå])|\bopt\b|[().]/gi

/**
 * True when the text between two instrument names joins them into one label:
 * a "/", "-", "&", "+" or "," with nothing around it but the details a label
 * carries ("s / ", " BC / ", " 1 - "). Words in between ("Flute with Piano",
 * "Trumpet Tune for Organ") or plain space (two list columns read as one
 * line) do not join.
 */
function joinsNames(gap: string): boolean {
  const rest = gap.replace(/^e?s(?![a-zæøå])/i, "").replace(JOINER_DETAIL, "")
  return /[/&,+–-]/.test(rest) && /^[\s/&,+–-]*$/.test(rest)
}

/**
 * The instruments one line names as a single label, in reading order: the
 * first name and every name joined to the one before it ("1st Bb
 * Cornet/Trumpet", "Oboe-Bells", "C Flute-Piccolo"). One hit when the line
 * names one instrument, or names several that are not joined.
 */
function labelChain(hits: AliasHit[], view: string): AliasHit[] {
  const chain = hits.slice(0, 1)
  for (const hit of hits.slice(1)) {
    const prev = chain[chain.length - 1]
    if (!joinsNames(view.slice(prev.end, hit.pos))) break
    chain.push(hit)
  }
  return chain
}

const SHORT_NAMES: Readonly<Record<string, string>> = {
  trb: "Trombone",
  tbn: "Trombone",
  bar: "Baritone",
  euph: "Euphonium",
}

/** "Bb Trb", "Bar 1", "Bass": a key, a short name, a number. */
const SHORT_NAME = /^((?:B[b♭h]?|E[b♭h]?|C|F)\s+)?(trb|tbn|bar|euph|bass)\b\.?(\s*\d)?$/i

/**
 * The second line of a shared label in short names, written out: "Trb., Bar 1"
 * under "Bb Tenor Sax" is "Trombone, Baritone 1", and "Bb Trb, Bar, Bass" is
 * "Bb Trombone, Baritone, Bb Bass". Otherwise the page is filed under its
 * first name only, and the trombone does not find its sheet.
 *
 * "Trb" and "Bar" are no aliases: they stand as cues inside the music and as
 * staff labels on scores ("C Trb/Bar 1"), on over 100 lines of the stored
 * pages (2026-12-23). So only a line in the label's place that holds two or
 * more of these names and nothing else is read this way.
 */
function spellOutShortNames(line: string, y: number | undefined): string {
  if (y !== undefined && y > LABEL_BLOCK_TOP) return line
  const parts = line.split(/[,/]/).map((p) => p.trim()).filter(Boolean)
  const names = parts.map((p) => SHORT_NAME.exec(p))
  if (parts.length < 2 || !names.some((m) => m && m[2].toLowerCase() !== "bass")) return line
  if (names.some((m) => m === null)) return line
  // A bare "Bass" names no instrument; with the line's key it is the tuba.
  const lineKey = names[0]?.[1] ?? ""
  return names
    .map((m) => {
      const [, key = "", name = "", number = ""] = m ?? []
      const full = SHORT_NAMES[name.toLowerCase()]
      return full ? `${key}${full}${number}` : `${key || lineKey}Bass${number}`
    })
    .join(", ")
}

/**
 * The line with every title in quotation marks replaced by spaces, so the
 * positions stay. A part page prints the movement it is in over the music
 * ("Silver Bells", "The Bells of Notre Dame (Reprise)"), and a name in such a
 * title is not the page's part: it read as bells on every page of the medley,
 * which gave parts like "tuba+bells" and made the pages of different parts
 * look like copies of each other (*Holiday Cheer*, 2026-11-22).
 *
 * OCR often loses one of the two marks. A closing mark stands right after the
 * title ('4 Easy Three(= Silver Bells"'): the words before it are the title,
 * back to the first character a title does not have. A lone opening mark
 * counts only when it is a curly one: a straight one can be a misread letter
 * ('"rash Cymbal'). Norwegian prints «...», Dutch and German „...”.
 */
function blankQuotedTitles(text: string): string {
  const blank = (m: string) => " ".repeat(m.length)
  return text
    .replace(/["“”„«»](?=\S)[^"“”„«»]*\S["“”«»]/g, blank)
    .replace(/[\p{L}][\p{L}\s'’.,!()-]*(?<=\S)(?:["”»]|“(?=\s|$))/gu, blank)
    .replace(/[“„«](?=\S).*$/, blank)
}

/** A "©" alone is no copyright line: OCR reads time signatures as one. */
const COPYRIGHT_LINE = /copyright|©\s*\d{4}|\ball rights\b|\balle (?:rettigheter|rechten)\b/i
/** The credit and source lines that stand in the block with them, in English,
 *  Norwegian and Dutch ("Tekst og musikk: ...", "Muziek van ..."). */
const COPYRIGHT_BLOCK_LINE = new RegExp(
  [
    COPYRIGHT_LINE.source,
    "\\b(?:words|music|lyrics)\\b.*\\bby\\b",
    "\\b(?:tekst|musikk|melodi|muziek)\\b.*(?:\\b(?:av|van|door)\\b|:)",
    "^from the\\b|^fra (?:filmen|musikalen|serien|tv)|^uit (?:de|het)\\b",
  ].join("|"),
  "i",
)
/** How far above and below a title in a copyright block its lines are looked
 *  for: two blocks side by side put two lines of each in between. */
const COPYRIGHT_BLOCK_REACH = 3

/**
 * Whether a line stands inside the copyright block at the foot of a medley's
 * first page, which prints each song's title over its owners ("SILVER BELLS"
 * between "All Rights Reserved" and "from the Paramount Picture"). A
 * copyright line above is asked for, not just a credit: a part's label stands
 * between the credits of the page's header.
 */
function inCopyrightBlock(lines: string[], i: number): boolean {
  const above = lines.slice(Math.max(0, i - COPYRIGHT_BLOCK_REACH), i)
  const below = lines.slice(i + 1, i + 1 + COPYRIGHT_BLOCK_REACH)
  return above.some((l) => COPYRIGHT_LINE.test(l)) && below.some((l) => COPYRIGHT_BLOCK_LINE.test(l))
}

/** Words that may stand between a number with a dot and the name of a part
 *  label ("2. Solo Kornett", "3. stemme klarinett"). */
const LABEL_LEAD_WORD = /^(?:solo|opt|part|parti|stemme|stemma|og|and|bass|bas|alt|alto|tenor|soprano|sopran|bari|bariton|baritone|snare|drum|el|french)$/i

/**
 * Whether the line is a song's title that only mentions an instrument. Two
 * shapes, both with a word in front of the name that no label has there:
 *
 * - "of" or "of the" right before the name: "Carol Of The Bells". Read as the
 *   instrument it was a third name on a flex part's first page, which made
 *   the page an instrument list, and the flute's a bells part; and the title
 *   line was taken, so the set got its subtitle's name (2026-11-24).
 * - a song's number and a word before the name: "7. Jingle Bells". A label
 *   prints a key, an ordinal or a word like "Solo" there ("2. Bb Klarinett",
 *   "3. Bass Clarinet").
 *
 * Both were counted on all 6186 stored pages on 2026-11-24: no part's own
 * label has either shape. A bare "Jingle Bells" is left alone: a percussion
 * part names its sleigh bells so.
 */
function isTitleNaming(line: string): boolean {
  const hit = findAliasHits(line.toLowerCase())[0]
  if (!hit) return false
  const before = line.slice(0, hit.pos)
  if (/\p{L}{2,}.*\bof\s+(?:the\s+)?$/iu.test(before)) return true
  // The word right before the name: OCR can glue a label to the end of a
  // song's title ("1. O Little Town Of Bethlehem (3rd) Bb Clarinet").
  const numbered = /^\s*\d{1,2}\.\s*(?:\P{N}*\s)?(\p{L}{3,})\s+$/u.exec(before)
  return numbered !== null && !LABEL_LEAD_WORD.test(numbered[1])
}

/** What follows the instrument's name on a section credit: "by", "arr. by",
 *  "arranged by", or "av" in Norwegian. OCR reads "by" as "bv". */
const SECTION_CREDIT_WORDS = /^[\s.]*(?:arr(?:\.|anged|angement|angert)?\s*)?(b[yv]|av)/i

/**
 * Whether the line credits the person who wrote one section's music:
 * "Percussion by TONY McCUTCHEN", "Perc. arr. by NICK ANGELIS". A piece for
 * a marching drumline prints it under the arranger on the first page of every
 * part, and it names no part. Read as a label it was "percussion" voice 1 on
 * every percussion page, where `pickPageInstrument` takes that entry over
 * "Snare" or "Cymbals": the parts of *Uprising* became one voice and voice
 * dedupe hid seven of them (2026-12-10).
 *
 * The credit phase of `parse` cannot do this. It blanks credit lines in the
 * header text only, and the unfiltered lines are matched whole.
 */
function isSectionCredit(line: string): boolean {
  const hit = findAliasHits(line.toLowerCase())[0]
  if (!hit) return false
  const tail = line.slice(hit.end)
  const words = SECTION_CREDIT_WORDS.exec(tail)
  if (!words) return false
  const name = tail.slice(words[0].length)
  if (/^\s+\S/.test(name)) return true
  // "byWILL RAPP": OCR glued the name to the word.
  return words[1].toLowerCase() === "by" && /^\p{Lu}\p{L}{2,}/u.test(name)
}

// ---------------------------------------------------------------------------
// Flex parts: "3 in Eb" over the instruments that may play it
// ---------------------------------------------------------------------------

/** "3 in Eb": the number of a flex arrangement's part and its transposition.
 *  OCR reads the number 1 as "l" or "I", and a flat as "h". */
const FLEX_PART = /^\s*[1-9lI]\s*in\s*([A-G](?:b|♭|h)?)(?![A-Za-zæøå♭])\s*/

/** A voice number in brackets in front of a name: "(1st) Trombone", one part
 *  the band may hold several of. It opens a label, not a list of details. */
const BRACKET_ORDINAL = /^\s*\(\s*[1-9](?:st|nd|rd|th)\s*\)/i

/** A "(" that opens a detail ("(Bass Clef)"), not a bracketed ordinal. */
const DETAIL_PAREN = /\((?!\s*[1-9](?:st|nd|rd|th)\s*\))/i

/** The key of a line that is a flex part's number and key and nothing else. */
function flexPartLineKey(line: string): string | undefined {
  const m = FLEX_PART.exec(line)
  if (!m || m[0].length < line.trimEnd().length) return undefined
  return KEY_PATTERNS.find(({ aliases }) => aliases.includes(m[1].toLowerCase()))?.canonical
}

/**
 * A flex part's running header ("3 in C ((1st) Trombone / (1st) Baritone)",
 * "3 in Eb / (2nd) Alto Saxophone / (1st) Eb Horn") as the label its first
 * page prints, with the part's key: "(1st) Trombone / (1st) Baritone". Left
 * as it was, the part number read as a copy count and the label came out as
 * "in C ((1st) Trombone / (1st) Baritone". Undefined for any other line.
 */
function flexPartHeader(line: string): { label: string; key: string } | undefined {
  const m = FLEX_PART.exec(line)
  const key = m ? KEY_PATTERNS.find(({ aliases }) => aliases.includes(m[1].toLowerCase()))?.canonical : undefined
  if (!m || !key) return undefined
  let label = line.slice(m[0].length).replace(/^[/:,–-]\s*/, "").trim()
  if (!/^[(\p{L}\d]/u.test(label)) return undefined
  // The bracket around the whole label; OCR can lose one side of it.
  const count = (sign: string) => label.split(sign).length - 1
  if (/^\((?!\s*[1-9](?:st|nd|rd|th)\s*\))/i.test(label)) {
    label = label.slice(1)
    if (count(")") > count("(")) label = label.replace(/\)(?=[^)]*$)/, "")
  } else if (count(")") > count("(")) {
    label = label.replace(/\)(?=[^)]*$)/, "")
  }
  label = label.trim()
  return findAliasHits(label.toLowerCase()).length > 0 ? { label, key } : undefined
}

/** A song's number and title that OCR glued to the end of a label line:
 *  "(2nd) Alto Saxophone 1. O Little Town Of Bethlehem". */
const GLUED_SONG = /\s+\d{1,2}\.\s+\p{L}.*\p{L}{2}.*$/u

/** A label line without the dot leaders and marks a list prints after it. */
function trimLabel(text: string): string {
  return stripSymbolTokens(text).replace(/[\s.·…*:,;]+$/, "").replace(/\s{2,}/g, " ").trim()
}

/** The details that may follow the last name of a label on its line: plural
 *  "s", a key, a clef, a voice number. What comes after is not the label
 *  (OCR glues the title on: "2nd Bb Cornet/Trumpet O Come, Little Children"). */
const LABEL_TAIL =
  /^(?:[Ee]?[Ss](?![A-Za-zæøå]))?(?:\s*\(?(?:(?:[Ii]n\s+)?[A-G](?:b|♭|#)?(?![A-Za-zæøå])|[TtBb]\.?\s?[Cc]\.?(?![A-Za-zæøå])|(?:[Tt]reble|[Bb]ass)\s+[Cc]lef|\d+(?:st|nd|rd|th)?(?![A-Za-zæøå])|I{1,3}(?![A-Za-zæøå]))\)?)*/

/** An ordinal in front of a later name of a shared label: "/ (1st) Eb Horn". */
const LATER_NAME_ORDINAL = /(?<=[/&,+–-]\s*)\(?\s*[1-9](?:st|nd|rd|th)\s*\)?(?=\s)/gi

/**
 * The entries of a shared label, read from its first name. A later name's own
 * number is not the part's: "(2nd) Alto Saxophone / (1st) Eb Horn" is alto
 * saxophone 2, and "Bass Clarinet / (3rd) Bb Trombone" the one bass clarinet.
 * A number after the last name ("Cornet/Trumpet 1") is the whole label's.
 */
function expandShared(line: string, first: AliasHit): InstrumentEntry[] {
  const end = line.toLowerCase().indexOf(first.alias.toLowerCase()) + first.alias.length
  const own = line.slice(0, end) + line.slice(end).replace(LATER_NAME_ORDINAL, "")
  const entries = expandParts(own, first.canonical, first.alias)
  if (own === line) return entries
  const { raw } = expandParts(line, first.canonical, first.alias)[0]
  return entries.map((e) => ({ ...e, raw }))
}

/** The printed label of a shared part on one line, cut after its last name. */
function sharedLineLabel(raw: string, lastAlias: string): string {
  const text = stripSymbolTokens(raw)
  const at = text.toLowerCase().lastIndexOf(lastAlias.toLowerCase())
  if (at < 0) return trimLabel(text)
  const end = at + lastAlias.length
  const tail = LABEL_TAIL.exec(text.slice(end))?.[0] ?? ""
  return trimLabel(text.slice(0, end + tail.length))
}

// ---------------------------------------------------------------------------
// Glued list lines: two rows of an instrument list read as one line
// ---------------------------------------------------------------------------

/** A list line opens with its copy count and a hyphen: "4 - Bb Trumpet 1". */
const LIST_COUNT_OPENER = /^\s*\d+\s*[-–]\s*(?=[A-Za-zÆØÅæøå]|\d+(?:st|nd|rd|th)\b)/

/** A copy count inside a line: a number and a hyphen with a word after it. */
const INNER_COUNT_MARKER = /\s\d{1,2}\s*[-–]\s*(?=[A-Za-zÆØÅæøå]|\d+(?:st|nd|rd|th)\b)/g

/** What may stand between the copy count and the name of a list entry: an
 *  ordinal, "Solo", a key. */
const LIST_ENTRY_LEAD = /^(?:(?:\d+(?:st|nd|rd|th|ST|ND|RD|TH)|[Ss]olo|SOLO|[A-G](?:b|♭|#)?)\s+)*/

/** A list also counts the score: "1 - Conductor", "1 - Full Score". */
const LIST_SCORE_WORD = /^(?:conductor|full\s+score|score|partitur)(?![a-zæøå])/i

/** True when the text names a list entry: an instrument or the score. */
function startsListEntry(text: string): boolean {
  const rest = text.replace(LIST_ENTRY_LEAD, "")
  return LIST_SCORE_WORD.test(rest) || startsWithInstrumentAlias(rest)
}

/** A number and a dot at the start of a line, and what follows. */
const DOT_NUMBERED = /^\s*(\d{1,2})\.\s*(?=\p{L})(.*)$/u

/** A page marker after a part's label: "- 2". */
const LABEL_PAGE_MARKER = /^\s*(?:[-–]\s*\d)?\s*$/

/** True when the line is a part's label with a dot ordinal and nothing else:
 *  "2. KLARINETT Bb", not the tracklist line "4. TRUMPET TUNE". */
function isDotOrdinalLabel(line: string): boolean {
  const tail = DOT_NUMBERED.exec(line)?.[2]?.replace(LIST_ENTRY_LEAD, "")
  if (tail === undefined) return false
  const hit = findAliasHits(tail.toLowerCase())[0]
  if (!hit || hit.pos !== 0) return false
  const rest = tail.slice(hit.end)
  return LABEL_PAGE_MARKER.test(rest.slice(LABEL_TAIL.exec(rest)?.[0].length ?? 0))
}

/** At least this many rows make a numbered list. */
const NUMBERED_LIST_MIN_ROWS = 3

/**
 * True when the lines are a numbered list of instruments ("1. Flute",
 * "2. Oboe", "3. Horn"): no number comes twice, and the rows name different
 * instruments. Then the number is the row's, not the part's. A list of parts
 * ("1. Klarinett", "2. Klarinett", "1. Trompet") repeats a number or a name.
 */
function isNumberedInstrumentList(lines: string[]): boolean {
  const rows = lines.flatMap((line) => {
    const m = DOT_NUMBERED.exec(line)
    const hit = m ? findAliasHits(m[2].toLowerCase())[0] : undefined
    return m && hit ? [{ number: m[1], name: hit.canonical }] : []
  })
  return (
    rows.length >= NUMBERED_LIST_MIN_ROWS &&
    new Set(rows.map((r) => r.number)).size === rows.length &&
    new Set(rows.map((r) => r.name)).size === rows.length
  )
}

/**
 * Cut a list line that holds two or more list rows into its rows.
 *
 * OCR sometimes reads two stacked rows of an instrument list as one tall
 * line: "4 - Bb Trumpet 1 4 - Bb Trumpet 2", "8 - Flute 1 - Conductor"
 * (Themes from Jurassic Park, 2026-11-11). Read as one line, the copy count
 * of the second row ("4") became a voice number of the first: a false
 * "Trumpet 4" in the set's voice list, and a raw text that mixed both rows.
 *
 * A line is cut only when it opens with a copy count itself ("4 - ") and the
 * same marker comes again further in, outside brackets, with a list entry
 * after it: an instrument name (a key or an ordinal may come first) or the
 * score. So a part's own label ("Flute 1 - Piccolo", no count in front), a
 * page marker ("4 - Trombone 1 - 2", a number after the hyphen) and a title
 * after the name ("2 - Trumpet 2 - Jingle Bells") stay one line.
 */
function splitGluedListLine(text: string): string[] {
  if (!LIST_COUNT_OPENER.test(normalizeLeadingICount(text))) return [text]
  const cuts: number[] = []
  INNER_COUNT_MARKER.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = INNER_COUNT_MARKER.exec(text)) !== null) {
    const before = text.slice(0, m.index)
    const depth = (before.match(/\(/g) ?? []).length - (before.match(/\)/g) ?? []).length
    if (depth > 0) continue
    if (!startsListEntry(text.slice(m.index + m[0].length))) continue
    cuts.push(m.index + 1)
  }
  if (cuts.length === 0) return [text]
  const bounds = [0, ...cuts, text.length]
  return bounds.slice(1).map((end, k) => text.slice(bounds[k], end).trim())
}

interface MatchedLine {
  lineIdx: number
  alias: string
  entries: InstrumentEntry[]
  /** Every instrument the line names as its label (canonical names). */
  names: string[]
  /** A percussion label block folded into one "percussion" entry. */
  folded?: boolean
  /** One row of a glued list line (see `splitGluedListLine`). */
  gluedRow?: boolean
}

/**
 * OCR sometimes puts an accent on a plain Latin vowel ("Álto Sax. 1" on the
 * "In The Bleak Midwinter" score, 2026-11-16), and the alias match then
 * misses "alto sax". No instrument alias uses these accents, so fold them.
 * The Nordic letters (æ, ø, å) and ä/ö are real letters in aliases and stay.
 */
function foldOcrAccents(text: string): string {
  return text.replace(/[áàâÁÀÂéèêÉÈÊíìîÍÌÎóòôÓÒÔúùûÚÙÛ]/g, (c) =>
    c.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
  )
}

/**
 * "Eb Alto Saxophone 2" with its left end lost and the "l" read as "I" is "Ito
 * Saxophone 2" (*A klezmer karnival*, 2026-12-23), which then matched the bare
 * "saxophone". No other saxophone's name ends in "lto".
 */
function restoreAltoSax(text: string): string {
  return text.replace(/^\s*[Il|1]to(?=\s+sax)/i, "Alto")
}

/**
 * Fold the label block at the top of a part page into one entry.
 *
 * The block is the first matched line and the matched lines stacked right
 * under it in its column: two lines or more.
 *
 *  - A block that names 2 to 4 different instruments is a shared part: one
 *    sheet for all of them ("Trombones" / "Baritone BC" / "Bassoon"). It
 *    becomes one entry named by all of them, with the block as its label.
 *    Before, three names made the page an overview with no voice.
 *  - A block of percussion names only, with no "Percussion" line among them
 *    ("Snare Drum" / "Cymbals" / "Bass Drum" / "Sleigh Bells"), is the
 *    percussion part with the list as its label text, as "Percussion I:
 *    Snare Drum, Bass Drum" is. Before, the first line read named the page,
 *    so three scans of one page with different cut edges became three voices.
 *
 * An instrument list or a score is left alone: it names many instruments
 * down the page, so its top block is longer than a label or other names
 * follow. Lines without positions (Vision lines, tests) count as stacked
 * when they follow each other directly.
 */
function foldLabelBlock(
  matched: MatchedLine[],
  groups: Array<{ text: string; span: number[] }>,
  layout: WrapLayout,
  yPositions: number[] | undefined,
): MatchedLine[] {
  const first = matched[0]
  if (!first) return matched
  if (yPositions && (yPositions[first.lineIdx] ?? 0) > LABEL_BLOCK_TOP) return matched

  // Without line boxes: the next line in reading order, and not far down
  // the page when the y positions are known (staff labels on a score).
  const followsDirectly = (a: number, b: number) =>
    b === a + 1 &&
    layout.sameSize(a, b) &&
    (!yPositions || (yPositions[b] ?? 0) - (yPositions[a] ?? 0) <= LABEL_BLOCK_GAP_PAGE)

  const block = [first]
  for (const next of matched.slice(1)) {
    const lastEnd = Math.max(...groups[block[block.length - 1].lineIdx].span)
    const where = layout.stacked(lastEnd, next.lineIdx)
    if (where === "other-column") continue
    // A tempo mark between the two: the label ended above it, and the name
    // below it is a cue ("Alto Saxophone 1" / "Slowly" / "Cl. 2").
    if (where === "under" && layout.textBetween(lastEnd, next.lineIdx)) break
    if (where === "under" || (where === "unknown" && followsDirectly(lastEnd, next.lineIdx))) block.push(next)
    else break
  }

  // One line is not a block. A line that names several instruments is
  // already one shared entry, and a one-line percussion label ("Bells,
  // Cymbals") keeps its reading: an instrument list prints the same line, so
  // the page and the list still agree.
  if (block.length < 2) return matched
  const blockNames = [...new Set(block.flatMap((m) => m.names))]
  if (blockNames.length < 2) return matched
  // A copy count in front ("4-1st Bb Clarinet", "3 Percussion II") is a line
  // of an instrument list, never a part's own label.
  // So is a row of names with a number and a dot ("1. Klarinett", "1. Trompet").
  if (block.some((m) => /^\d+\./.test(groups[m.lineIdx].text.trim()))) return matched
  if (block.some((m) => COUNT_PREFIX.test(groups[m.lineIdx].text.trim()))) return matched
  const inBlock = new Set(block)
  const beside = [
    ...new Set(matched.filter((m) => !inBlock.has(m)).flatMap((m) => m.names)),
  ].filter((n) => !blockNames.includes(n))
  const lineLabels = block.map(
    (m) => m.entries[0]?.label ?? trimLabel((m.entries[0]?.raw ?? "").replace(GLUED_SONG, "")),
  )
  const pageIndex = block.flatMap((m) => m.entries).find((e) => e.pageIndex !== undefined)?.pageIndex
  const rest = matched.filter((m) => !inBlock.has(m))

  if (blockNames.every(isPercussionName)) {
    // "Percussion I:" above its equipment already names the part.
    if (blockNames.some((n) => PERCUSSION_UMBRELLA_NAMES.has(n))) return matched
    // A bracket list alone is the detail of a part whose name line was not
    // read ("(Marimba, Chimes)" under a lost "Mallet Percussion"): which
    // percussion part it is cannot be told, so it keeps the old reading.
    if (block.some((m) => /^\s*\(/.test(m.entries[0]?.raw ?? ""))) return matched
    if (beside.some((n) => !isPercussionName(n))) return matched
    const score = first.entries[0]?.score
    const folded: InstrumentEntry = {
      name: "percussion",
      key: "",
      voice: 1,
      raw: lineLabels.join(", "),
      equipment: blockNames,
      ...(score !== undefined ? { score } : {}),
      ...(pageIndex !== undefined ? { pageIndex } : {}),
    }
    return [
      { lineIdx: first.lineIdx, alias: "percussion", entries: [folded], names: blockNames, folded: true },
      ...rest,
    ]
  }

  if (blockNames.length > MAX_SHARED_NAMES) return matched
  if (beside.length > MAX_NAMES_BESIDE_LABEL) return matched
  const label = lineLabels.join(" / ")
  const name = sharedPartName(blockNames)
  const entries = first.entries.map((e) => ({
    ...e,
    name,
    raw: label,
    label,
    ...(pageIndex !== undefined ? { pageIndex } : {}),
  }))
  return [{ lineIdx: first.lineIdx, alias: first.alias, entries, names: blockNames }, ...rest]
}

export function matchInstruments(
  lines: string[],
  yPositions?: number[],
  geometry?: LineGeometry,
): {
  entries: InstrumentEntry[]
  matchedIndices: Set<number>
  /** How many different instruments the lines name, a shared part counted
   *  by each instrument on its label. */
  distinctNames: number
} {
  const matchedIndices = new Set<number>()
  const matched: MatchedLine[] = []

  const layout = wrapLayout(lines, geometry)
  const groups = groupParentheticalContinuations(lines, layout)
  const numberedList = isNumberedInstrumentList(lines)

  for (let i = 0; i < groups.length; i++) {
    if (!groups[i].text) continue
    const rows = splitGluedListLine(groups[i].text)
    const gluedRow = rows.length > 1
    for (const row of rows) {
      // "3 in Eb" alone: a flex part's number, over its label. It names no
      // instrument (`findPartTranspositionKey` reads its key) and no song.
      if (flexPartLineKey(row)) {
        matchedIndices.add(i)
        continue
      }
      const flex = flexPartHeader(row)
      const rawLine = spellOutShortNames(flex ? flex.label : row, yPositions?.[i])
      // Orphan paren-tail: a line that closes a paren without opening one
      // (e.g. "timpani)" stranded from a "Percussion II (...)" umbrella whose
      // merge bailed on a column-listing-prefix line). Matching it as
      // `timpani` would surface a fake sub-instrument fragment.
      const opens = (rawLine.match(/\(/g) ?? []).length
      const closes = (rawLine.match(/\)/g) ?? []).length
      if (closes > opens && opens === 0) continue

      // Mid-paren fragment: a lowercase-first line that ends with a continuation
      // comma and has no parens (e.g. "chimes, vibes, suspended cymbal,") is
      // the middle of a multi-line parenthetical we couldn't merge cleanly.
      // Real overview listing entries either start with a count digit or
      // capital letter and don't terminate with a bare comma.
      if (/^[a-z][\s\S]*,\s*$/.test(rawLine.trim()) && opens === 0 && closes === 0) {
        continue
      }

      const unnumbered = numberedList ? rawLine.replace(DOT_NUMBERED, "$2") : rawLine
      const header = normalizeJoinedPartHeader(restoreAltoSax(foldOcrAccents(unnumbered)))
      const cleaned = !yPositions || yPositions[i] <= NAMED_PART_TOP_SHARE
        ? normalizeNoisyPartHeader(header)
        : header
      const line = normalizeLeadingICount(normalizePercussionRoman(normalizeLstOcr(cleaned)))
      if (isNarrativeLine(line)) continue
      if (isTracklistLine(line)) continue
      if (isTitleNaming(stripSymbolTokens(line))) continue
      // A section credit names no part. It still counts as used: the title
      // pass must not read "Percussion by ..." as the page's title.
      if (isSectionCredit(stripSymbolTokens(line))) {
        for (const idx of groups[i].span) matchedIndices.add(idx)
        continue
      }
      // Strip symbol tokens for alias matching but pass original line to expandParts
      const stripped = stripSymbolTokens(line)
      // Only what comes before a cue or a "with" can name the page's part. The
      // raw label stays the whole line (expandParts gets `line`).
      const unquoted = inCopyrightBlock(lines, i) ? "" : blankQuotedTitles(stripped)
      const otherParts = OTHER_PARTS_PATTERN.exec(unquoted)
      const lower = (otherParts ? unquoted.slice(0, otherParts.index) : unquoted).toLowerCase()

      // When the line carries a parenthetical detail listing (e.g.
      // "Percussion I (snare drum, bass drum, bell tree)"), the umbrella
      // instrument appears before the '('. Try alias matching against the
      // prefix first so the umbrella wins over the sub-items inside the
      // parenthesis. Fall back to the full line so a parenthetical
      // disambiguator like "Baritone (Bass Clef)" or a standalone
      // "(Eb Clarinet)" still matches.
      const parenIdx = lower.search(DETAIL_PAREN)
      const matchingViews =
        parenIdx > 0 ? [lower.slice(0, parenIdx), lower] : [lower]

      let lineMatched = false
      for (const view of matchingViews) {
        if (lineMatched) break
        for (const { canonical, alias } of ALL_ALIASES) {
          const aliasLower = alias.toLowerCase()
          const pos = view.indexOf(aliasLower)
          if (pos === -1) continue

          // Ensure word boundary: char before must not be a letter
          if (pos > 0 && /[a-z]/i.test(view[pos - 1])) continue

          // For whole-word-only aliases (short tokens that are also prefixes of
          // unrelated words, e.g. "kor" in "korps"), also require a boundary
          // AFTER the alias so the match can't bleed into a longer word.
          if (WHOLE_WORD_ALIASES.has(aliasLower)) {
            const charAfter = view[pos + aliasLower.length]
            if (charAfter !== undefined && /[a-zæøå]/i.test(charAfter)) continue
          }

          // A label that names several different instruments is one shared
          // part: "1st Bb Cornet/Trumpet", "Oboe-Bells", "C Flute-Piccolo".
          // The first name gives the key, the voice and the group; before, the
          // longest alias won ("Oboe-Bells" was filed as bells). Percussion
          // names only are one part's equipment, not a shared part: there the
          // longest alias still names the line, and `foldLabelBlock` reads a
          // label block of them as the percussion part.
          const hits = findAliasHits(view)
          const chain = labelChain(hits, view)
          const chainNames = [...new Set(chain.map((h) => h.canonical))]
          const allPercussion = hits.every((h) => isPercussionName(h.canonical))
          const shared =
            !allPercussion && chainNames.length >= 2 && chainNames.length <= MAX_SHARED_NAMES
          const names = shared
            ? chainNames
            : allPercussion
              ? [...new Set(hits.map((h) => h.canonical))]
              : [canonical]
          const expanded = (
            shared
              ? expandShared(line, chain[0]).map((e) => ({
                ...e,
                name: sharedPartName(chainNames),
                label: sharedLineLabel(e.raw, chain[chain.length - 1].alias),
              }))
              : expandParts(line, canonical, alias)
          ).map((e) => (flex && !e.key ? { ...e, key: flex.key } : e))
          if (yPositions) {
            const score = 1.0 - 0.7 * yPositions[i]
            for (const entry of expanded) {
              entry.score = score
            }
          }
          matched.push({
            lineIdx: i,
            alias: shared ? chain[0].alias : alias,
            entries: expanded,
            names,
            ...(gluedRow ? { gluedRow } : {}),
          })
          for (const idx of groups[i].span) matchedIndices.add(idx)
          lineMatched = true
          break // first match wins for this view
        }
      }

      // Standalone bare "Bass" label → tuba. American marching-band sets (e.g.
      // Bill Moffit's "Soundpower" series) print the tuba/sousaphone part as a
      // lone "BASS" with no key — unlike the brass-band "Eb Bass" / "Bb Bass"
      // forms that the dictionary already carries. A bare "bass" alias is
      // deliberately ABSENT from the dictionary so it can't steal compound
      // labels ("Bass Cl.", "Bass Tbn."), but those always match something else
      // first ("cl.", "tbn.", or their full names), so firing this only when
      // NOTHING else matched and the line's letters spell exactly "bass" is
      // safe: every compound bass ("Bass Clarinet", "Bass Drum", "El. Bass",
      // "String Bass", "Bassoon") already matched above. Without this, a lone
      // "BASS" part page carries no instrument, so classifyPage falls through to
      // "cover" and the part page can be picked as the note set's cover.
      if (!lineMatched && stripSymbolTokens(line).toLowerCase().replace(/[^a-z]/g, "") === "bass") {
        const expanded = expandParts(line, "tuba", "bass")
        if (yPositions) {
          const score = 1.0 - 0.7 * yPositions[i]
          for (const entry of expanded) {
            entry.score = score
          }
        }
        matched.push({ lineIdx: i, alias: "bass", entries: expanded, names: ["tuba"] })
        for (const idx of groups[i].span) matchedIndices.add(idx)
        lineMatched = true
      }

      // A part named by its label, not by an instrument ("Bass Line
      // Reinforcement"). Only when nothing else matched and the line says
      // nothing more, like the bare "Bass" above, and only in the page's
      // header.
      const namedPart = lineMatched ? undefined : namedPartOf(line)
      if (namedPart && (!yPositions || yPositions[i] <= NAMED_PART_TOP_SHARE)) {
        // One entry: the part has no numbered voices, so a number on the
        // line ("2 - Bass Line Reinforcement", two copies) is not a range.
        const expanded = expandParts(line, namedPart.name, namedPart.name).slice(0, 1).map((entry) => ({
          ...entry,
          key: "",
          voice: 1,
          label: namedPart.label,
        }))
        if (yPositions) {
          const score = 1.0 - 0.7 * yPositions[i]
          for (const entry of expanded) {
            entry.score = score
          }
        }
        matched.push({ lineIdx: i, alias: namedPart.name, entries: expanded, names: [namedPart.name] })
        for (const idx of groups[i].span) matchedIndices.add(idx)
        lineMatched = true
      }

      // A song title that holds an instrument's name, or a line that names
      // another part after a cue or a "with", still counts as used, as it did
      // when that name was taken as the page's: the title pass must not read
      // "Cue: Oboe Solo (St. Mute)" as the page's title.
      if (!lineMatched && unquoted !== stripped && findAliasHits(stripped.toLowerCase()).length > 0) {
        for (const idx of groups[i].span) matchedIndices.add(idx)
      }
      if (!lineMatched && otherParts) {
        const tail = stripped.slice(otherParts.index + otherParts[0].length)
        if (matchInstruments([tail]).entries.length > 0) {
          for (const idx of groups[i].span) matchedIndices.add(idx)
        }
      }
    }
  }

  // Cue-line dedup: on conductor scores, in-staff cue annotations
  // ("mp Cl.2", "Bass Cl. p", "Bass Cl.") match the abbreviated "cl." alias
  // and produce duplicates of the real left-column entries ("Clarinet in B 2",
  // "Bass Clarinet"). Drop a matched line when every (canonical, voice) it
  // produces is also produced by another matched line whose matched alias is
  // strictly longer — the longer alias is the canonical left-column label,
  // the shorter is the abbreviated cue. The lines remain in matchedIndices
  // so the caller still treats them as consumed (no title fallback grabbing
  // a cue token).
  const cueDropped = new Set<MatchedLine>()
  for (const m of matched) {
    const covered = matched.some(
      (other) =>
        other.lineIdx !== m.lineIdx &&
        other.alias.length > m.alias.length &&
        m.entries.every((e) =>
          other.entries.some((oe) => oe.name === e.name && oe.voice === e.voice),
        ),
    )
    if (covered) cueDropped.add(m)
  }
  // A row of a glued list line that OCR also read as a line of its own
  // ("4 - B Trumpet 1" next to the glued "4 - Bb Trumpet 1 4 - Bb Trumpet 2")
  // is the same list entry twice: the line of its own is kept. So is the
  // first of two glued lines that hold the same row.
  const sameEntry = (a: InstrumentEntry, b: InstrumentEntry) =>
    a.name === b.name && a.key === b.key && a.voice === b.voice && a.clef === b.clef
  const kept = matched.filter((m) => !cueDropped.has(m))
  const repeatedRows = new Set(
    kept.filter(
      (m, at) =>
        m.gluedRow &&
        m.entries.every((e) =>
          kept.some(
            (other, otherAt) =>
              other.lineIdx !== m.lineIdx &&
              (!other.gluedRow || otherAt < at) &&
              other.entries.some((oe) => sameEntry(oe, e)),
          ),
        ),
    ),
  )
  const activeMatched = foldLabelBlock(
    kept.filter((m) => !repeatedRows.has(m)),
    groups,
    layout,
    yPositions,
  )

  // Drop stacked instrument labels: when one matched row sits much closer to
  // the row above it than the typical inter-row gap, the row's labels share a
  // staff with the row above rather than label a separate one. Common in
  // band scores where a single percussion staff is labeled with both
  // "Cymbal" and "Bass Drum". The higher (smaller-y) row wins; the stacked
  // row's entries are dropped. The lines remain in matchedIndices so the
  // caller still treats them as consumed.
  //
  // We cluster matched lines into rows first (lines within
  // ROW_CLUSTER_TOLERANCE of one another belong to the same row) and base
  // the median on inter-ROW gaps. Without the row clustering, a back-cover
  // instrumentation list laid out in three columns (instrument labels at
  // nearly identical y across three columns) collapses the median toward
  // zero — every multi-column row then looks "stacked" on the previous one
  // and legitimately separate instruments (3rd & 4th Horns in F sitting in
  // a different column from Bells & Cymbals at the same y) get dropped.
  const dropped = new Set<MatchedLine>()
  const ROW_CLUSTER_TOLERANCE = 0.01
  if (yPositions && activeMatched.length >= 3) {
    // The rows of a glued list line are left out: the line's center sits
    // between the two rows it holds, half a row below the row above it.
    const sorted = activeMatched.filter((m) => !m.gluedRow).sort(
      (a, b) => yPositions[a.lineIdx] - yPositions[b.lineIdx],
    )
    const rows: Array<{ y: number; members: typeof sorted }> = []
    for (const m of sorted) {
      const y = yPositions[m.lineIdx]
      const last = rows[rows.length - 1]
      if (last && y - last.y <= ROW_CLUSTER_TOLERANCE) {
        last.members.push(m)
        last.y = (last.y * (last.members.length - 1) + y) / last.members.length
      } else {
        rows.push({ y, members: [m] })
      }
    }
    if (rows.length >= 3) {
      const rowGaps = rows.slice(1).map((r, i) => r.y - rows[i].y)
      const median = [...rowGaps].sort((a, b) => a - b)[Math.floor(rowGaps.length / 2)]
      for (let i = 1; i < rows.length; i++) {
        if (rowGaps[i - 1] < median * 0.5) {
          for (const m of rows[i].members) dropped.add(m)
        }
      }
    }
  }

  const entries: InstrumentEntry[] = []
  const named = new Set<string>()
  for (const m of activeMatched) {
    if (dropped.has(m)) continue
    entries.push(...m.entries)
    const counted = m.folded ? m.names : m.entries.flatMap((e) => sharedPartNames(e.name))
    for (const name of counted) named.add(name)
  }

  if (entries.length === 0) {
    const part = flexPartLabel(lines, yPositions)
    if (part) {
      matchedIndices.add(part.lineIdx)
      // It names no instrument: a source that reads one wins over it (`parse`).
      return { entries: [part.entry], matchedIndices, distinctNames: 0 }
    }
  }

  return { entries, matchedIndices, distinctNames: named.size }
}

/** "Part 6 in Eb", "Part 1, Bb", "Part 7a in C", "PART 3", "Part 7 - 2": a flex part's
 *  number and key with no instrument name. OCR reads the number 1 as "l" or
 *  "I", and a flat as "h". A page marker may follow. */
const FLEX_PART_LABEL =
  /^\s*part\s*([1-9lI])([a-c])?(?:(?:\s*in\s*|\s*,\s*)([A-G](?:b|♭|h)?)|(?:\s*,\s*|\s+)([bt])\.?\s*c\.?)?\s*(?:[-–]\s*(\d{1,2}))?\s*$/i

/** "Soloist 2 in Bb", "Aspirant Solo 2 in Eb", "Aspirant Solo 3 Bb (TC)": a
 *  numbered solo part and its key. OCR can glue the title to the line. */
const SOLOIST_LABEL = /^\s*(?:soloist|aspirant\s?solo)\s*([1-9])\s*(?:in\s*|,\s*)?([A-G](?:b|♭|h)?)(?![A-Za-zæøå♭])/i

/** The number, key and page marker of a flex part's label, and what it is. */
function readPartLabel(line: string): { kind: "part" | "soloist"; number: string; key?: string; clef?: string; page?: string } | undefined {
  const part = FLEX_PART_LABEL.exec(line)
  if (part) {
    const number = part[1].replace(/[lI]/, "1") + (part[2] ?? "").toLowerCase()
    return { kind: "part", number, key: part[3], clef: part[4], page: part[5] }
  }
  const soloist = SOLOIST_LABEL.exec(line)
  return soloist ? { kind: "soloist", number: soloist[1], key: soloist[2] } : undefined
}

/**
 * A flex part that prints only its number and key ("Part 6 in Eb") and no
 * instrument, so the band decides who plays it. It is read as a voice named
 * by its label, the shape of a named part (`NAMED_PARTS`): name "part 6", the
 * key kept so "Part 6 in Eb" and "Part 6 in Bb" stay two voices, label
 * "Part 6 in Eb". A numbered solo part is one too ("Aspirant Solo 2 in Eb" is
 * "Soloist 2 in Eb"). Only on a page that names no instrument (Pie Jesu prints
 * "Part 1 in C" under "Flute 2": there the line is only the key), only in the
 * page's header, and only when one such line is on the page (a flex score
 * prints "PART 1" to "PART 5" down its staves). Seen 2026-11-30: 62 of the
 * 69 pages of *Veni, Veni Emmanuel* had no voice.
 */
function flexPartLabel(
  lines: readonly string[],
  yPositions?: readonly number[],
): { lineIdx: number; entry: InstrumentEntry } | undefined {
  const hits = lines.flatMap((line, lineIdx) => {
    const read = readPartLabel(stripSymbolTokens(line))
    return read ? [{ lineIdx, read }] : []
  })
  if (hits.length !== 1) return undefined
  const { lineIdx, read } = hits[0]
  if (yPositions && yPositions[lineIdx] > NAMED_PART_TOP_SHARE) return undefined
  const printedKey = read.key?.toLowerCase()
  const key = printedKey ? (KEY_PATTERNS.find(({ aliases }) => aliases.includes(printedKey))?.canonical ?? "") : ""
  if (printedKey && !key) return undefined
  const word = read.kind === "part" ? "Part" : "Soloist"
  const clef = read.clef ? (read.clef.toLowerCase() === "b" ? "bass" : "treble") : undefined
  const edition = key ? ` in ${key}` : read.clef ? ` ${read.clef.toUpperCase()}.C.` : ""
  const entry: InstrumentEntry = {
    name: `${read.kind} ${read.number}`,
    key,
    voice: 1,
    raw: lines[lineIdx],
    label: `${word} ${read.number}${edition}`,
    ...(clef ? { clef } : {}),
    ...(yPositions ? { score: 1.0 - 0.7 * yPositions[lineIdx] } : {}),
    ...(read.page ? { pageIndex: Number(read.page) } : {}),
  }
  return { lineIdx, entry }
}

/** A cut label counts only when at least this many letters of the
 *  instrument's name are left: "LARINET" and "LUTE" do, "BOE" and "E" do not. */
const CUT_LABEL_MIN_LETTERS = 4

/** Letters a cut word in front of a whole family name ("LTO" in "LTO
 *  SAXOPHONE") must keep. */
const CUT_WORD_MIN_LETTERS = 3

/** Ends of names that are an instrument's whole name themselves, one the
 *  alias list does not hold: "Althorn" is not a cut "Valthorn", "Guitar" not
 *  a cut "Electric Guitar". */
const CUT_LABEL_OWN_NAMES = new Set(["althorn", "guitar", "gitar"])

const letterCount = (text: string): number => text.replace(/[^a-zæøå]/gi, "").length

/** What is left of a part's label when the scan cut its left end off. */
export interface CutLabel {
  /** Every instrument with a name that ends the way the line begins: for
   *  "LARINET 3" the clarinet, and the alto, bass and contrabass clarinet. */
  names: string[]
  /** The voice number printed after the name, or undefined when the line
   *  prints none there (a number in front of the name was cut off with it). */
  voice?: number
  /** The instrument the parser reads in the line on its own, when the cut is
   *  in a word in front of it: "saxophone" for "ARITONE SAXOPHONE", which is
   *  a baritone saxophone. Undefined when the cut is in the name itself. */
  covers?: string
  /** The clef the line prints ("ARITONE T.C."). */
  clef?: Clef
  /** A page marker after the name ("- 2"). */
  pageIndex?: number
}

/**
 * Read a part's label whose left end the scanner cut off: "LARINET 3" for
 * "B♭ CLARINET 3", "ROMBONE 2", "ASSOON". Undefined when the line is not one.
 *
 * The line must begin with the end of an instrument name (the cut is at the
 * left edge, so what is left of the name opens the line), at least
 * `CUT_LABEL_MIN_LETTERS` letters of it, and hold nothing after the name but
 * what a label carries: a plural "s", a voice number, a key, a clef, a page
 * marker. A line that names an instrument in full is not a cut label, but
 * one that names a family in full after a cut word is ("ARITONE SAXOPHONE",
 * "ENOR SAXOPHONE"): `covers` then holds the family the parser reads.
 *
 * It does not say which instrument: the words in front of the name are gone,
 * so "LARINET" may be a clarinet, an alto or a bass clarinet. The caller
 * picks among `names` with what it knows about the set (`completeCutLabels`
 * in core's analyze stage), which is why `matchInstruments` does not use it.
 */
export function readCutLabel(line: string): CutLabel | undefined {
  const text = stripSymbolTokens(line)
  const lower = text.toLowerCase()
  // A line that names an instrument in full is not a cut label, unless the
  // cut is in a word in front of that name ("ARITONE SAXOPHONE"): the hit
  // then starts after the line's first letter and the cut name covers it.
  const hits = findAliasHits(lower)
  if (hits.some((h) => h.pos === 0)) return undefined

  let tail = ""
  let names: string[] = []
  for (const { canonical, alias } of ALL_ALIASES) {
    const aliasLower = alias.toLowerCase()
    // Abbreviations ("cl.", "tbn.") are too short to be told from noise.
    if (aliasLower.includes(".")) continue
    for (let lost = 1; lost < aliasLower.length; lost++) {
      const rest = aliasLower.slice(lost)
      if (letterCount(rest) < CUT_LABEL_MIN_LETTERS) break
      if (!lower.startsWith(rest)) continue
      if (CUT_LABEL_OWN_NAMES.has(rest)) break
      // The name ends there: no letter follows but a plural "s".
      if (/^(?!s(?![a-zæøå]))[a-zæøå]/.test(lower.slice(rest.length))) break
      if (rest.length > tail.length) {
        tail = rest
        names = [canonical]
      } else if (rest.length === tail.length && !names.includes(canonical)) {
        names.push(canonical)
      }
      break
    }
  }
  if (names.length === 0) return undefined
  if (hits.some((h) => h.end > tail.length)) return undefined
  // What is left of the cut word must say which one it was: "LTO" (alto)
  // does, a lone "E" does not.
  if (hits.length > 0 && letterCount(lower.slice(0, hits[0].pos)) < CUT_WORD_MIN_LETTERS) return undefined
  const covers = hits.length > 0 ? hits[0].canonical : undefined

  // Only a label's own details may follow the name. The clef is taken out
  // first, as `expandParts` does: its "B" would read as a key.
  const after = text
    .slice(tail.length)
    .replace(OPT_PATTERN, " ")
    .replace(PAREN_CLEF_PATTERN, " ")
    .replace(BARE_CLEF_WORD_PATTERN, " ")
    .replace(BARE_CLEF_PATTERN, " ")
  const details = LABEL_TAIL.exec(after)?.[0] ?? ""
  const { pageIndex, stripped: rest } = extractPageIndex(after.slice(details.length))
  if (/[^\s.,:;·…*-]/.test(rest)) return undefined

  const numbers = parseVoiceNumbersStrong(details)
  const voice = numbers[0] ?? parseBareDigits(details)[0]
  // From the line as it came: a clef OCR read as a symbol is a token there.
  const { clef } = extractClef(line)
  return {
    names,
    ...(covers ? { covers } : {}),
    ...(voice !== undefined ? { voice } : {}),
    ...(clef ? { clef } : {}),
    ...(pageIndex !== undefined ? { pageIndex } : {}),
  }
}

export function getCanonicalInstrumentNames(): string[] {
  return INSTRUMENTS.map((def) => def.canonical)
}

/** Every spelling the parser reads as `canonical` ("bells" → "bells",
 *  "mallets", "glockenspiel", "klokkespill"), so a search can find a voice by
 *  its Norwegian name. Empty for a name the parser does not know. */
export function getInstrumentAliases(canonical: string): string[] {
  return INSTRUMENTS.find((def) => def.canonical === canonical)?.aliases.slice() ?? []
}

/**
 * Collapse expanded InstrumentEntry[] back into one group per overview line.
 * Entries that share the same `raw` value are merged, collecting their voices.
 */
export function groupOverviewInstruments(entries: InstrumentEntry[]): VoiceGroup[] {
  const groups: VoiceGroup[] = []
  const byRaw = new Map<string, VoiceGroup>()

  for (const entry of entries) {
    const existing = byRaw.get(entry.raw)
    if (existing) {
      if (!existing.voices.includes(entry.voice)) {
        existing.voices.push(entry.voice)
        existing.voices.sort((a, b) => a - b)
      }
    } else {
      const group: VoiceGroup = {
        name: entry.name,
        key: entry.key,
        voices: [entry.voice],
        raw: entry.raw,
        ...(entry.label ? { label: entry.label } : {}),
        ...(entry.clef ? { clef: entry.clef } : {}),
      }
      groups.push(group)
      byRaw.set(entry.raw, group)
    }
  }

  return groups
}
