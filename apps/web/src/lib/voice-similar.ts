/**
 * "Finnes stemmen fra før?": before a voice rename is saved, find what the
 * new name could mean instead, so a rename does not leave two voices for
 * one part (docs/spec.md, *Renamed voices*).
 *
 *  - In the same set: another voice the parser reads the name as ("Perc. 1"
 *    is percussion voice 1), or one already shown under the same text. The
 *    member is offered to move the pages there instead.
 *  - In the org's other sets: names members already gave the voice, so the
 *    library keeps one name per part ("Trompet 1" everywhere, not also
 *    "Trp 1").
 *
 * Pure: the server action runs it, the tests call it directly.
 */
import { matchInstruments } from "@notegruva/parser"
import { normalizeVoiceName, parseVoiceNameId, voiceNameId, type VoiceIdentity, type VoiceNames } from "@/lib/voice-names"

/** A voice of the set as its row shows it. */
export interface SetVoice {
  instrument: VoiceIdentity
  /** The whole name shown: the member's rename, else the detected heading. */
  heading: string
}

/** A name other sets gave the voice, and in how many sets. */
export interface LibraryName {
  name: string
  sets: number
}

const MAX_MATCHES = 3

/** The one voice the parser reads a typed name as; null for none or several. */
export function parseVoiceName(name: string): VoiceIdentity | null {
  const text = normalizeVoiceName(name)
  if (!text) return null
  const { entries } = matchInstruments([text])
  if (entries.length !== 1) return null
  const [e] = entries
  return { name: e.name, key: e.key, voice: e.voice, ...(e.clef ? { clef: e.clef } : {}) }
}

/** "B♭" and "Bb" are one key. */
function foldKey(key: string | undefined): string {
  return (key ?? "").replace(/♭/g, "b").replace(/♯/g, "#").toLowerCase()
}

/**
 * Same instrument and number. A key, a clef or a flex part tells two voices apart only
 * when both have one: "Trompet 1" (no key) is the "1st Bb Trumpet".
 */
export function sameVoice(a: VoiceIdentity, b: VoiceIdentity): boolean {
  if (a.name !== b.name || (a.voice ?? 1) !== (b.voice ?? 1)) return false
  const ka = foldKey(a.key)
  const kb = foldKey(b.key)
  if (ka && kb && ka !== kb) return false
  if (a.clef && b.clef && a.clef !== b.clef) return false
  if (a.part && b.part && a.part !== b.part) return false
  return true
}

/** Case, spaces and punctuation do not make a name different. */
export function foldName(name: string): string {
  return name.toLocaleLowerCase("nb").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}

/**
 * The other voices of the set the typed name means: the ones the parser
 * reads it as, and the ones shown under the same text. None from the parser
 * when it reads the name as the renamed voice itself, since that is a better
 * name for the same part. A row with the renamed voice's own id is left out:
 * its pages could not move anywhere. A row with several voices ("1st & 2nd
 * Horns") comes as one `SetVoice` per voice, and counts once for its text. An
 * exact key match comes first.
 */
export function findSameSetVoices(name: string, self: VoiceIdentity, others: readonly SetVoice[]): SetVoice[] {
  const text = foldName(name)
  if (!text) return []
  const parsed = parseVoiceName(name)
  const meansOther = parsed !== null && !sameVoice(parsed, self)
  const selfId = voiceNameId(self)
  const seen = new Set<string>()
  const matches = others.filter((o) => {
    if (voiceNameId(o.instrument) === selfId) return false
    if (meansOther && sameVoice(parsed, o.instrument)) return true
    if (foldName(o.heading) !== text) return false
    const row = [text, o.instrument.name, foldKey(o.instrument.key), o.instrument.clef ?? "", o.instrument.part ?? ""].join("|")
    if (seen.has(row)) return false
    seen.add(row)
    return true
  })
  const exactKey = (o: SetVoice) => (parsed && foldKey(parsed.key) === foldKey(o.instrument.key) ? 0 : 1)
  return [...matches].sort((a, b) => exactKey(a) - exactKey(b)).slice(0, MAX_MATCHES)
}

/**
 * The voice a typed name is for. The renamed voice when the parser reads no
 * voice or reads this one (it often has the key the name left out), else what
 * the parser reads.
 */
export function voiceMeant(name: string, self: VoiceIdentity): VoiceIdentity {
  const parsed = parseVoiceName(name)
  return parsed && !sameVoice(parsed, self) ? parsed : self
}

/**
 * Names the org's other sets gave `voice`, most used first. None when the
 * typed name is already one of them: the library agrees. `renamed` is each
 * other set's `note_sets.voice_names`.
 */
export function suggestLibraryNames(name: string, voice: VoiceIdentity, renamed: readonly VoiceNames[]): LibraryName[] {
  const typed = normalizeVoiceName(name)
  if (!typed) return []
  const setsByName = new Map<string, Set<number>>()
  renamed.forEach((names, i) => {
    for (const [id, n] of Object.entries(names)) {
      const v = parseVoiceNameId(id)
      if (!v || !sameVoice(v, voice)) continue
      const sets = setsByName.get(n) ?? new Set<number>()
      sets.add(i)
      setsByName.set(n, sets)
    }
  })
  if (setsByName.has(typed)) return []
  return [...setsByName]
    .map(([n, sets]) => ({ name: n, sets: sets.size }))
    .sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name, "nb"))
    .slice(0, MAX_MATCHES)
}

/** What "Lagre" on a rename did: saved, or held back because the name
 *  matches a voice that already exists. */
export type RenameResult =
  | { saved: true }
  | { saved: false; sameSet: SetVoice[]; library: LibraryName[] }
