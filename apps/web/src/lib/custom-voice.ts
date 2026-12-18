/**
 * "Ny stemme": a voice a person makes by hand for a page the parser could not
 * name (docs/spec.md, *Voices made by hand*). Hal Leonard prints a "Bass Line
 * Reinforcement" part; no alias reads it, so its pages had no voice.
 *
 * A custom voice is stored like any other voice, with no new column:
 * `{ name: <typed name, lower-cased>, key: "", voice: 1, label: <typed name>,
 * group: <the section the person chose> }`. What makes it custom is that the
 * parser does not know the name. Its section comes from the stored `group`,
 * since the name says nothing (`voiceGroupOf`).
 *
 * Pure: the server action, the dialog and the tests all use it.
 */
import {
  getCanonicalInstrumentNames,
  getInstrumentGroup,
  INSTRUMENT_GROUPS,
  namedPartOf,
  readFlexPart,
  sharedPartNames,
  type InstrumentGroupKey,
} from "@notegruva/parser"
import { voiceNameId, type VoiceIdentity } from "@/lib/voice-names"
import { foldName, parseVoiceName, sameVoice, type SetVoice } from "@/lib/voice-similar"

/** Longest name a person can give a new voice. */
export const NEW_VOICE_NAME_MAX_LENGTH = 100

const KNOWN_NAMES: ReadonlySet<string> = new Set(getCanonicalInstrumentNames())
const GROUP_KEYS: ReadonlySet<string> = new Set(INSTRUMENT_GROUPS.map((g) => g.key))

/** True when `group` is one of the instrument families (`INSTRUMENT_GROUPS`). */
export function isGroupKey(group: string | null | undefined): group is InstrumentGroupKey {
  return typeof group === "string" && GROUP_KEYS.has(group)
}

/**
 * True when the parser knows the voice's name: a canonical instrument, or a
 * shared part of canonical instruments ("cornet+trumpet").
 */
export function isKnownVoiceName(name: string): boolean {
  const names = sharedPartNames(name)
  return names.length > 0 && names.every((n) => KNOWN_NAMES.has(n))
}

/** A voice a person named by hand: the parser does not know its name. */
export function isCustomVoice(v: { name: string }): boolean {
  return !isKnownVoiceName(v.name)
}

/**
 * The section a voice sits in. A known instrument's comes from its name, as
 * always. A custom voice's comes from the group stored with it; with none (or
 * a bad one) it lands where its name says: "ikke-instrument", unless the
 * parser names the part by its label (`namedPartOf`).
 */
export function voiceGroupOf(v: { name: string; group?: string | null }): InstrumentGroupKey {
  if (isKnownVoiceName(v.name)) return getInstrumentGroup(v.name)
  // Without a stored group the name decides: a part the parser names by its
  // label ("bass line reinforcement") has a section, any other unknown name
  // gives "ikke-instrument".
  return isGroupKey(v.group) ? v.group : getInstrumentGroup(v.name)
}

/** The typed name, spaces collapsed and cut to the longest allowed. */
export function tidyVoiceLabel(typed: string): string {
  return typed.replace(/\s+/g, " ").trim().slice(0, NEW_VOICE_NAME_MAX_LENGTH).trim()
}

/**
 * The `name` a custom voice is keyed by: the label lower-cased. "+" and "|"
 * are taken out, because "+" marks a shared part and "|" splits a
 * `voiceNameId`.
 */
export function customVoiceName(label: string): string {
  return tidyVoiceLabel(label).toLocaleLowerCase("nb").replace(/[+|]+/g, " ").replace(/\s+/g, " ").trim()
}

/** What a page is assigned for a voice (`files.assigned_instrument`). */
export interface NewVoiceInstrument {
  name: string
  key: string
  voice: number
  clef?: string
  label?: string
  group?: string
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string
}

export type NewVoiceResolution =
  /** No name, or a custom voice with no section chosen. */
  | { kind: "invalid"; reason: "name" | "group" }
  /** The name is a voice the set already has: the page goes there. */
  | { kind: "existing"; voice: SetVoice }
  /** The parser reads the name as an instrument the set has no row for. */
  | { kind: "known"; instrument: NewVoiceInstrument }
  /** A voice of its own, named as typed. */
  | { kind: "custom"; instrument: NewVoiceInstrument & { label: string; group: InstrumentGroupKey } }

export interface NewVoiceInput {
  /** What the person typed. */
  name: string
  /** The section they chose; only used for a custom voice. */
  group?: string | null
  /** Every voice of the set as its row shows it. */
  voices: readonly SetVoice[]
  /**
   * "Lag som egen stemme": do not let the parser read the name as an
   * instrument. "Bass Line Reinforcement (Tuba)" reads as tuba; the person
   * can say it is a voice of its own. Ignored when the name is exactly an
   * instrument's name, so nobody makes a second "trumpet".
   */
  asTyped?: boolean
}

/**
 * What "Ny stemme" does with a typed name, in this order:
 *
 *  1. A row of the set shown under the same text: the page goes there.
 *  1b. A part the parser names by its label ("Bass Line Reinforcement"): a
 *     voice of its own in the section the parser gives it.
 *  2. The parser reads it as one voice ("2. trompet" is trumpet 2): the page
 *     goes to that voice of the set when it has one, else it gets that
 *     normal voice. Nobody makes a second "Trumpet 2" under another spelling.
 *  3. Otherwise a custom voice, which needs a section.
 */
export function resolveNewVoice(input: NewVoiceInput): NewVoiceResolution {
  const label = tidyVoiceLabel(input.name)
  const name = customVoiceName(label)
  if (!name) return { kind: "invalid", reason: "name" }

  const text = foldName(label)
  const sameText = input.voices.find((v) => foldName(v.heading) === text)
  if (sameText) return { kind: "existing", voice: sameText }

  // A part the parser names by its label ("Bass Line Reinforcement"): the
  // same voice analysis makes for such a page, under the parser's spelling.
  // Its section is known, so none has to be chosen; a chosen one wins.
  const named = namedPartOf(label)
  if (named) {
    const same = input.voices.find((v) => voiceNameId(v.instrument) === voiceNameId({ name: named.name }))
    if (same) return { kind: "existing", voice: same }
    const group = isGroupKey(input.group) ? input.group : getInstrumentGroup(named.name)
    return { kind: "custom", instrument: { name: named.name, key: "", voice: 1, label: named.label, group } }
  }

  // "Part 3 in F" typed in a flex set is that part, as if it was read.
  const flexPart = input.voices.some((v) => v.instrument.part) ? readFlexPart([label]) : undefined
  const part = flexPart ? { part: flexPart } : {}

  const forced = input.asTyped === true && !isKnownVoiceName(name)
  const parsed = forced ? null : parseVoiceName(label)
  if (parsed) {
    const meant = { ...parsed, ...part }
    const candidates = input.voices.filter((v) => sameVoice(meant, v.instrument))
    const exact = candidates.find((v) => voiceNameId(v.instrument) === voiceNameId(meant))
    const match = exact ?? candidates[0]
    if (match) return { kind: "existing", voice: match }
    return { kind: "known", instrument: { ...knownInstrument(parsed, label), ...part } }
  }

  const sameId = input.voices.find((v) => voiceNameId(v.instrument) === voiceNameId({ name, ...part }))
  if (sameId) return { kind: "existing", voice: sameId }
  if (!isGroupKey(input.group)) return { kind: "invalid", reason: "group" }
  return { kind: "custom", instrument: { name, key: "", voice: 1, label, group: input.group, ...part } }
}

/** A parsed voice as a page is assigned it. A shared part keeps the typed
 *  text as its printed label (docs/spec.md, *Shared parts*). */
function knownInstrument(parsed: VoiceIdentity, label: string): NewVoiceInstrument {
  return {
    name: parsed.name,
    key: parsed.key ?? "",
    voice: parsed.voice ?? 1,
    ...(parsed.clef ? { clef: parsed.clef } : {}),
    ...(sharedPartNames(parsed.name).length > 1 ? { label } : {}),
  }
}

/**
 * The label and section stored for a custom voice, found by its identity in
 * the set's expected list first and on its pages second. A page put on a
 * custom voice (picked in the voice list), or merged into it, gets these, so every page of the
 * voice names it the same way. Null for a known voice, or when nothing is
 * stored.
 */
export function storedCustomVoice(
  voice: VoiceIdentity,
  stored: ReadonlyArray<(VoiceIdentity & { label?: string; group?: string }) | null | undefined>,
): { label?: string; group: InstrumentGroupKey } | null {
  if (!isCustomVoice(voice)) return null
  const id = voiceNameId(voice)
  const same = stored.filter((s): s is VoiceIdentity & { label?: string; group?: string } => !!s && voiceNameId(s) === id)
  if (same.length === 0) return null
  const label = same.find((s) => s.label?.trim())?.label?.trim()
  const group = same.find((s) => isGroupKey(s.group))?.group
  return { ...(label ? { label } : {}), group: isGroupKey(group) ? group : "ikke-instrument" }
}

/**
 * The first lines of a page from the top, as OCR read them: what the dialog
 * offers as the name, and what the log keeps so the name can become a parser
 * alias later. Takes the `extract` stage result of the page.
 */
export function topOcrLines(extract: unknown, max = 3): string[] {
  if (typeof extract !== "object" || extract === null) return []
  const { lines, rawLines, ocrText } = extract as { lines?: unknown; rawLines?: unknown; ocrText?: unknown }
  const sorted = (list: unknown): string[] =>
    Array.isArray(list)
      ? list
          .flatMap((l) => {
            if (typeof l !== "object" || l === null) return []
            const { text, centerY } = l as { text?: unknown; centerY?: unknown }
            return typeof text === "string" ? [{ text, y: typeof centerY === "number" ? centerY : 0 }] : []
          })
          .sort((a, b) => a.y - b.y)
          .map((l) => l.text)
      : []
  const fromLines = sorted(lines)
  const fromText = typeof ocrText === "string" ? ocrText.split("\n").filter((t) => t.trim()) : []
  // The filtered lines can be empty on a page whose header OCR did read (a
  // label in the margin, or beside the title): then use everything it read.
  const texts = fromLines.length > 0 ? fromLines : fromText.length > 0 ? fromText : sorted(rawLines)
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of texts) {
    const text = tidyVoiceLabel(raw)
    // A lone letter or number is a page number or a rehearsal mark, and a
    // line with under two letters is OCR noise from the music (">1> >").
    const letters = text.match(/\p{L}/gu)?.length ?? 0
    if (text.length < 3 || letters < 2 || seen.has(text.toLowerCase())) continue
    seen.add(text.toLowerCase())
    out.push(text)
    if (out.length >= max) break
  }
  return out
}
