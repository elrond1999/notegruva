/**
 * Best-effort fuzzy match between a Notegruva-formatted voice label
 * (`formatVoiceLabel`) and a Styreportalen band's `Stemmer`-panel labels.
 *
 * The two systems use different conventions, so a strict equality check
 * skips far too many voices. Observed mismatches in the wild
 * (drift.styreportalen.no, May 2026) include:
 *
 *   wanted              | panel
 *   --------------------|-----------------------
 *   clarinet Bb 1       | Clarinet 1            (panel drops transposition)
 *   trumpet Bb 2        | Trumpet 2
 *   tuba Bb 1           | Tuba 1
 *   horn F 1            | Horn in F 1           (panel writes "in")
 *   baritone sax 1      | Baritone sax          (panel un-numbered)
 *   tenor sax 1         | Tenor sax
 *   bass clarinet 1     | Bass klarinett        (Norwegian label)
 *   bells 1             | Klokkespill           (Norwegian label)
 *   drum set 1          | Drums                 (other English word)
 *   alto clarinet Eb 1  | Alt clarinet          (Norwegian "alt")
 *   trombone 1          | Tenor trombone 1      (panel adds family qualifier)
 *   clarinet Bb solo    | Solo clarinet         (panel puts "solo" first)
 *
 * Strategy: progressively looser normalisations, first match wins.
 *
 *   1. case-insensitive equality
 *   2. canonicalise (synonyms + drop "in" + leading "solo" moved last +
 *      collapse whitespace)
 *   3. + drop trailing " 1"           (only if wanted has it)
 *   4. + drop transposition keys      (only if wanted has one)
 *   5. + both                         (only if wanted has both)
 *   6. drop the instrument's usual key on both sides (`USUAL_KEY`, and C
 *      on low brass)
 *   7. bare "trombone N" (any key, or solo) → "tenor trombone N"
 *   8. an Eb horn with no voice of its own → "tenor horn Eb" (one
 *      instrument, two names)
 *   9. a keyless horn / tenor horn takes its default key (`DEFAULT_KEY`)
 *  10. a key on an instrument whose voices are never named by key (bells,
 *      string bass, tuba, vocal) is dropped
 *
 * A flex part ("Part 3 in Eb", `flexPartName`) skips all of these: it only
 * finds a voice that is the same part in the same key.
 *
 * Steps 4-5 never land in a panel voice that names another key.
 *
 * A clef marker ("BC", "T.C.", "(B.C.)", "bass clef") is read out of both
 * sides first, wherever it sits: a label only matches a panel voice with the
 * same clef, or none when the label has none. "euphonium solo BC" finds
 * "Solo euphonium (B.C.)" but never plain "Solo euphonium", so a B.C. and a
 * T.C. part are never filed under one voice.
 *
 * Returns the original (unmodified) panel label that matched, or null.
 *
 * Stateless: callers worried about collisions (e.g. `tuba Bb 1` and
 * `tuba Eb 1` both wanting `Tuba 1`) should track assigned labels at the
 * call site.
 */

/**
 * Keys a part is normally written in, so the band leaves them out of the name
 * ("Clarinet 1", not "Clarinet in Bb 1"). Any other key is spelled out
 * ("Clarinet in Eb", "Horn in F 1").
 */
export const USUAL_KEY: Readonly<Record<string, string>> = {
  piccolo: "C",
  flute: "C",
  "alto flute": "G",
  oboe: "C",
  "english horn": "F",
  bassoon: "C",
  contrabassoon: "C",
  clarinet: "Bb",
  "bass clarinet": "Bb",
  "contrabass clarinet": "Bb",
  "alto clarinet": "Eb",
  "soprano sax": "Bb",
  "alto sax": "Eb",
  "tenor sax": "Bb",
  "baritone sax": "Eb",
  "bass sax": "Bb",
  trumpet: "Bb",
  cornet: "Bb",
  flugelhorn: "Bb",
  "piccolo trumpet": "Bb",
  baritone: "Bb",
  euphonium: "Bb",
}

/**
 * Low brass the band keeps in one voice whether the part is transposed or in
 * concert pitch, so a "Tuba in C" part goes into "Tuba 1". (Canonical names:
 * "alt trombone" reads as "alto trombone".)
 */
const PLAIN_IN_C: ReadonlySet<string> = new Set([
  "tuba",
  "sousaphone",
  "euphonium",
  "baritone",
  "trombone",
  "tenor trombone",
  "bass trombone",
  "alto trombone",
])

/**
 * The key a part is in when the page prints none. The band names these voices
 * with the key ("Horn in F 1"), so a keyless "horn 1" must still find them.
 */
export const DEFAULT_KEY: Readonly<Record<string, string>> = {
  horn: "F",
  "tenor horn": "Eb",
}

/**
 * A flex part's number and key: "Part 3 in Eb", "PART 7a in c", and the bare
 * "3 in Eb" some editions print, and the extra parts "Super Part in F" and
 * "Soloist 1 in C". Returns the one name such a voice has in the band's list
 * ("Part 3 in Eb"), or null for anything else. A number alone is not one.
 */
export function flexPartName(label: string): string | null {
  const m = label
    .trim()
    .replace(/♭/g, "b")
    .match(/^(?:(super part)|(soloist|part)?\s*(\d[a-c]?))(?:(?:\s+in\s+|\s*,\s*)([a-g]b?)|(?:\s+|\s*,\s*)([bt])\.?\s*c\.?)?$/i)
  if (!m || (!m[1] && !m[2] && !m[4] && !m[5])) return null
  const key = m[4] ? ` in ${m[4].charAt(0).toUpperCase()}${m[4].slice(1).toLowerCase()}` : ""
  if (m[1]) return `Super Part${key}`
  return `${m[2]?.toLowerCase() === "soloist" ? "Soloist" : "Part"} ${m[3].toLowerCase()}${key}${m[5] ? ` ${m[5].toUpperCase()}.C.` : ""}`
}

/** True when voices of the instrument are told apart by key in a band's list
 *  ("Clarinet in Eb", "Horn in F 1"). On any other a printed key says nothing
 *  about the voice ("Bells in C", "String Bass in C"). */
function namedByKey(name: string): boolean {
  return name in USUAL_KEY || name in DEFAULT_KEY
}

const SYNONYMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bklarinett\b/g, "clarinet"],
  [/\bklokkespill\b/g, "bells"],
  [/\btrommesett\b/g, "drums"],
  [/\bdrum set\b/g, "drums"],
  [/\balt\b/g, "alto"],
]

function canonicalize(s: string): string {
  let out = s.toLowerCase().replace(/♭/g, "b")
  for (const [re, rep] of SYNONYMS) out = out.replace(re, rep)
  return out
    .replace(/\s+in\s+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(solo|junior) (.+)$/, "$2 $1")
}

const CLEF_MARK = /\(?\b(?:([tb])\.?c\.?|(treble|bass) clef)\)?(?=\s|$)/

/** Split a canonical label into its clef ("tc" / "bc" / null) and the rest. */
function splitClef(s: string): { clef: string | null; rest: string } {
  const m = s.match(CLEF_MARK)
  if (!m) return { clef: null, rest: s }
  const clef = m[1] ? `${m[1]}c` : m[2] === "treble" ? "tc" : "bc"
  return { clef, rest: s.replace(m[0], "").replace(/\s+/g, " ").trim() }
}

function stripKey(s: string): string {
  return s.replace(/\b(bb|eb)\b/g, "").replace(/\s+/g, " ").trim()
}

function keyOf(s: string): string | null {
  return s.match(/\b(bb|eb)\b/)?.[1] ?? null
}

function stripVoiceOne(s: string): string {
  return s.replace(/\s+1$/, "").trim()
}

/**
 * "oboe c 1" → "oboe 1": drop the key only where it is the instrument's usual
 * one, or C on low brass (`PLAIN_IN_C`).
 */
function dropUsualKey(s: string): string {
  const m = s.match(/^(.+?) ([a-g]b?)\b(.*)$/)
  if (!m) return s
  const plain = USUAL_KEY[m[1]]?.toLowerCase() === m[2] || (m[2] === "c" && PLAIN_IN_C.has(m[1]))
  return plain ? `${m[1]}${m[3]}`.trim() : s
}

export function matchVoice(wanted: string, panel: ReadonlyArray<string>): string | null {
  const lc = wanted.toLowerCase().trim()

  let m = panel.find((p) => p.toLowerCase() === lc)
  if (m) return m

  // A flex part is its number and its key, nothing looser: "Part 3 in Eb" is
  // not "Part 3", and finds the "3 in Eb" an earlier sync made.
  const flex = flexPartName(wanted)
  if (flex) return panel.find((p) => flexPartName(p) === flex) ?? null

  const w = splitClef(canonicalize(wanted))
  const wc = w.rest
  const pcs = panel.flatMap((p) => {
    const { clef, rest } = splitClef(canonicalize(p))
    return clef === w.clef ? [{ raw: p, c: rest }] : []
  })

  m = pcs.find((p) => p.c === wc)?.raw
  if (m) return m

  const hasTrailingOne = /\s1$/.test(wc)
  const hasKey = /\b(bb|eb)\b/.test(wc)

  if (hasTrailingOne) {
    const wcN = stripVoiceOne(wc)
    m = pcs.find((p) => p.c === wcN)?.raw
    if (m) return m
  }

  // Never into a panel voice that names another key: a B♭ horn is not
  // "Horn in Eb 1".
  const sameKey = pcs.filter((p) => {
    const k = keyOf(p.c)
    return k === null || k === keyOf(wc)
  })

  if (hasKey) {
    const wcK = stripKey(wc)
    m = sameKey.find((p) => stripKey(p.c) === wcK)?.raw
    if (m) return m
  }

  if (hasKey && hasTrailingOne) {
    const wcKN = stripVoiceOne(stripKey(wc))
    m = sameKey.find((p) => stripVoiceOne(stripKey(p.c)) === wcKN)?.raw
    if (m) return m
  }

  // Any usual key ("oboe C 1" → "Oboe", "english horn F 1" → "English horn"),
  // on both sides. An unusual one stays, so "trumpet C 1" never lands in the
  // B♭ "Trumpet 1".
  const wcU = dropUsualKey(wc)
  if (wcU !== wc) {
    m = pcs.find((p) => {
      const pc = dropUsualKey(p.c)
      return pc === wcU || pc === stripVoiceOne(wcU)
    })?.raw
    if (m) return m
  }

  // "trombone N" → "Tenor trombone N": the panel often qualifies the family
  // (Tenor / Bass / Alt), but our parser emits the bare name. Default to
  // "tenor", the most common voice-numbered variant. Bb, Eb or C goes ("Bb
  // Trombone 1" is the brass-band tenor), a lone voice 1 also finds an
  // unnumbered "Tenor trombone", and the solo voice finds "Solo tenor trombone".
  const tromb = stripKey(dropUsualKey(wc)).match(/^trombone (\d+|solo|junior)$/)
  if (tromb) {
    const targets = [`tenor trombone ${tromb[1]}`]
    if (tromb[1] === "1") targets.push("tenor trombone")
    m = pcs.find((p) => targets.includes(stripKey(dropUsualKey(p.c))))?.raw
    if (m) return m
  }

  // An Eb horn is the tenor horn (althorn): American editions print "2nd Eb
  // Horn", the band's list says "Tenor horn in eb 2". Only when the band has
  // no "Horn in Eb" voice of that number (matched above).
  const ebHorn = wc.match(/^horn eb (\d+|solo|junior)$/)?.[1]
  if (ebHorn) return matchVoice(`tenor horn Eb ${ebHorn}${w.clef ? ` ${w.clef}` : ""}`, panel)

  // A keyless horn is in its default key: "horn 1" finds "Horn in F 1".
  for (const [name, key] of Object.entries(DEFAULT_KEY)) {
    const rest = wc.match(new RegExp(`^${name} (\\d+|solo|junior)$`))?.[1]
    if (rest) return matchVoice(`${name} ${key} ${rest}${w.clef ? ` ${w.clef}` : ""}`, panel)
  }

  // A key on an instrument no band names by key: "bells C 1" is "Klokkespill",
  // "string bass C 1" is "String bass".
  const keyed = wc.match(/^(\D+?) ([a-g]b?)\b(.*)$/)
  if (keyed && !namedByKey(keyed[1])) {
    return matchVoice(`${keyed[1]}${keyed[3]}${w.clef ? ` ${w.clef}` : ""}`, panel)
  }

  return null
}

/**
 * What a part looks for in the band's list: its own label and, for a shared
 * part (one sheet for several instruments), the label of each instrument it
 * names ("cornet Bb 1", "trumpet Bb 1").
 */
export interface VoiceTarget {
  label: string
  members?: ReadonlyArray<string>
  /** A part the parser names by its printed label: with no voice of its
   *  own name in the band's list it goes under `OTHER_VOICE`. */
  other?: boolean
}

/**
 * The one voice every part the parser names by its printed label is filed
 * under ("Bass Line Reinforcement", "Convertible Bass Line"). The file keeps
 * its own name, so it is found in the entry; the band's list gets this one
 * voice, not one per label.
 */
export const OTHER_VOICE = "Annet"

/**
 * The band's voices a part is filed under, or none when it has no place.
 *
 * A voice named by the part's own label wins. A shared part with no such
 * voice goes under the voice of every instrument it names ("1st Bb
 * Cornet/Trumpet" → "Cornet 1" and "Trumpet 1": the portal lets one file
 * carry several voices), but only when the band has all of them. With one
 * missing it has no place, so the caller offers the plain voices it lacks
 * ("Trumpet 1"), never a voice named by the label. A part with no standard
 * name (`other`) goes under `OTHER_VOICE` when the band has it.
 */
export function matchVoices(target: VoiceTarget, panel: ReadonlyArray<string>): string[] {
  const own = matchVoice(target.label, panel)
  if (own) return [own]
  if (target.other) {
    const other = panel.find((p) => p.trim().toLowerCase() === OTHER_VOICE.toLowerCase())
    return other ? [other] : []
  }
  const members = target.members ?? []
  if (members.length < 2) return []
  const found = members.flatMap((m) => matchVoice(m, panel) ?? [])
  return found.length === members.length ? [...new Set(found)] : []
}
