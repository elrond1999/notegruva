import type { Credits } from "./types.js"

type CreditRole = keyof Credits

interface CreditPattern {
  role: CreditRole
  /** Additional role to populate (e.g. "words and music" → composers + lyricists) */
  alsoRole?: CreditRole
  pattern: RegExp
}

const CREDIT_PATTERNS: CreditPattern[] = [
  // "words and music by" / "tekst og musikk av" → both composers and lyricists
  { role: "composers", alsoRole: "lyricists", pattern: /\bwords\s+and\s+music\s+by\s+(.+)/i },
  { role: "composers", alsoRole: "lyricists", pattern: /\btekst\s+og\s+musikk\s+av\s+(.+)/i },

  // Music / composers
  { role: "composers", pattern: /\bmusic\s+by\s+(.+)/i },
  { role: "composers", pattern: /\bmusikk\s+av\s+(.+)/i },
  // Colon forms — anchored to start of (sub)line to avoid matching "All About Music: ..."
  { role: "composers", pattern: /^music\s*:\s*(.+)/i },
  { role: "composers", pattern: /^musikk\s*:\s*(.+)/i },

  // Lyrics / lyricists
  { role: "lyricists", pattern: /\bwords\s+by\s+(.+)/i },
  { role: "lyricists", pattern: /\blyrics\s+by\s+(.+)/i },
  { role: "lyricists", pattern: /\btekst\s+av\s+(.+)/i },
  { role: "lyricists", pattern: /^words\s*:\s*(.+)/i },
  { role: "lyricists", pattern: /^lyrics\s*:\s*(.+)/i },
  { role: "lyricists", pattern: /^tekst\s*:\s*(.+)/i },

  // Arrangers — check "arranged by" before short "arr." to avoid partial matches.
  // "Arrangert for janitsjarkorps av Idar …" inserts a target-ensemble phrase
  // between the verb and the name; the lazy "for X av" segment matches that.
  { role: "arrangers", pattern: /\barranged\s+by\s+(.+)/i },
  { role: "arrangers", pattern: /\barrangert(?:\s+for\s+\S+(?:\s+\S+){0,3}?)?\s+av\s+(.+)/i },
  // "Arr.: X" and "arr. : X" print both a period and a colon.
  { role: "arrangers", pattern: /\barr[.:][\s:]*(?:by\s+)?(.+)/i },

  // Recording artists
  { role: "recordingArtists", pattern: /\bas\s+recorded\s+by\s+(.+)/i },
  { role: "recordingArtists", pattern: /\brecorded\s+by\s+(.+)/i },
  { role: "recordingArtists", pattern: /\bperformed\s+by\s+(.+)/i },
  { role: "recordingArtists", pattern: /\binnspilt\s+av\s+(.+)/i },
]

// A single OCR line often combines multiple credits, e.g.
// "Musikk: Carl-Andreas Næss. Tekst: Grethe Myhre Skottene". Split such lines
// into per-role segments before pattern matching so the greedy `(.+)` capture
// for one role doesn't swallow the next role's name.
const ROLE_KEYWORD = "(?:musikk|musik|music|tekst|lyrics|words|arr(?:angert|anged)?|composed|performed|recorded|innspilt)"
const CREDIT_BOUNDARY = new RegExp(`[.,;]\\s+(?=${ROLE_KEYWORD}\\b)`, "i")

function splitCreditSegments(line: string): string[] {
  return line.split(CREDIT_BOUNDARY).map((s) => s.trim()).filter(Boolean)
}

/**
 * Fix OCR artifacts like "andjerry" → "and jerry" (lowercase followed by uppercase
 * without space, likely a missing space before "and"/"og").
 */
function fixOcrArtifacts(text: string): string {
  // Insert space when lowercase letter is directly followed by "and" or "og" + uppercase
  return text
    .replace(/([a-z])(and)([A-Z])/g, "$1 $2 $3")
    .replace(/([a-z])(og)([A-Z])/g, "$1 $2 $3")
}

/**
 * Split a name list on commas, slashes, ampersands, and "and"/"og" conjunctions.
 * E.g. "John Smith, Jane Doe and Bob" → ["John Smith", "Jane Doe", "Bob"]
 * E.g. "Lennon/McCartney" → ["Lennon", "McCartney"]
 * A colon at either end is print around the name, not part of it.
 */
export function splitNames(raw: string): string[] {
  const fixed = fixOcrArtifacts(raw)
  return fixed
    .split(/,|\/|&|\band\b|\bog\b/i)
    .map((s) => s.replace(/^[\s:]+|[\s:]+$/g, ""))
    .filter(Boolean)
}

/**
 * Detect lines like "Svein Gundersen & Trygve Hoff" or "Lennon/McCartney" —
 * two or more name-like groups connected by &, /, "and", or "og". Marching
 * band covers commonly list composers this way without any "music by" prefix.
 *
 * Each part must look like a personal name: one or more capitalized words.
 */
const NAME_WORD = "\\p{Lu}[\\p{L}'\\-]+"
const NAME_GROUP = `${NAME_WORD}(?:\\s+${NAME_WORD})*`
const CONNECTOR = "(?:\\s*[&/]\\s*|\\s+(?:and|og)\\s+)"
const UNPREFIXED_COMPOSER_LINE = new RegExp(
  `^${NAME_GROUP}(?:${CONNECTOR}${NAME_GROUP})+$`,
  "u",
)

/**
 * Words that stand in lines of the same shape and name nobody: a subtitle
 * ("Fanfare & Funk", read as two composers on *New kids on the block*,
 * 2026-12-23), a part label ("Flute/Oboe"), a marking ("Slow & Steady"), the
 * ensemble ("Concert Band / Harmonie") or an exercise heading ("Melody and
 * Phrasing Skill"). One name made only of such words rules the line out; a
 * surname among them ("Trevor Horn") does not.
 */
const HEADING_WORDS = new Set([
  // Styles and forms.
  "blues", "disco", "fanfare", "funk", "groove", "hymn", "jazz", "latin", "march", "overture", "pop", "rock", "samba",
  "swing", "waltz",
  // Ensembles.
  "band", "brass", "choir", "concert", "harmonie", "messing", "orchestra", "strings", "winds", "woodwinds",
  // Tempo and feel.
  "bright", "clap", "fast", "slow", "steady", "stomp",
  // Credit and lesson headings.
  "arranger", "arrangør", "composer", "harmony", "komponist", "lyric", "lyrics", "melody", "music", "musikk", "phrasing",
  "rhythm", "skill", "tekst", "theory", "words",
])

/** Instruments, whole and short, and the keys in front of them ("Eb Clarinet"). */
const PART_WORDS = new Set([
  "alto", "baritone", "bass", "bassoon", "bells", "chimes", "cl", "clarinet", "cnt", "congas", "cornet", "crash", "cymbal",
  "cymbals", "drum", "drums", "euphonium", "flute", "glockenspiel", "guitar", "horn", "keyboards", "keys", "mallets",
  "marimba", "oboe", "percussion", "piano", "piccolo", "sax", "saxophone", "snare", "sop", "soprano", "string",
  "suspended", "sx", "tam-tam", "tambourine", "tenor", "timpani", "tri-toms", "triangle", "trb", "trombone", "trumpet",
  "tuba", "tubular", "vibes", "vibraphone", "xylo", "xylophone",
  "ab", "bb", "db", "eb", "es", "gb",
])

const madeOf = (name: string, ...sets: Set<string>[]) =>
  name.toLowerCase().split(/\s+/).every((word) => sets.some((set) => set.has(word)))

/**
 * "Arr. for fleksibel korpsbesetning:" says what the piece is arranged for, with
 * the name on the line below. Only what follows "by" or "av" is a name; the
 * ensemble read as one conflicts with the real arranger and splits a song in two.
 */
function arrangerNames(captured: string): string[] {
  if (!/^for\s/i.test(captured)) return splitNames(captured)
  const name = captured.match(/\s(?:by|av)\s+(.+)/i)
  return name ? splitNames(name[1]) : []
}

export function extractCredits(lines: string[]): { credits: Credits; matchedIndices: Set<number> } {
  const credits: Credits = {
    composers: [],
    lyricists: [],
    arrangers: [],
    recordingArtists: [],
  }
  const matchedIndices = new Set<number>()

  for (let i = 0; i < lines.length; i++) {
    const segments = splitCreditSegments(lines[i])
    let lineMatched = false
    for (const segment of segments) {
      for (const { role, alsoRole, pattern } of CREDIT_PATTERNS) {
        const m = segment.match(pattern)
        if (!m) continue

        const names = role === "arrangers" ? arrangerNames(m[1]) : splitNames(m[1])
        credits[role].push(...names)
        if (alsoRole) {
          credits[alsoRole].push(...names)
        }
        lineMatched = true
        break // first pattern match wins for this segment
      }
    }
    if (lineMatched) matchedIndices.add(i)
  }

  // Second pass: unprefixed composer lines ("Svein Gundersen & Trygve Hoff").
  // Only applied when no composer was found via explicit prefixes, to avoid
  // misreading random name lists elsewhere on the page.
  if (credits.composers.length === 0) {
    for (let i = 0; i < lines.length; i++) {
      if (matchedIndices.has(i)) continue
      const line = lines[i].trim()
      if (!UNPREFIXED_COMPOSER_LINE.test(line)) continue
      const names = splitNames(line)
      if (names.length < 2) continue
      // A subtitle or a marking still counts as used, so that it does not
      // become the page's title. A part label stays for the instrument pass.
      if (names.some((name) => madeOf(name, HEADING_WORDS))) {
        matchedIndices.add(i)
        continue
      }
      if (names.some((name) => madeOf(name, PART_WORDS, HEADING_WORDS))) continue
      credits.composers.push(...names)
      matchedIndices.add(i)
      break // only consume the first such line
    }
  }

  return { credits, matchedIndices }
}
