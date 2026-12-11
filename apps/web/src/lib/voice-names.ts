/**
 * Voice names a member typed over the detected one ("Gi stemmen nytt navn"),
 * stored on `note_sets.voice_names` as `{ [voiceNameId]: name }`. Keyed by the
 * voice's instrument, key, number, clef and flex part, not by the overview text, so a
 * re-analysis that rewrites the overview keeps the name. Every rename is also
 * logged to `voice_name_corrections` as a signal that the parser named the
 * voice wrong (docs/spec.md, *Renamed voices*).
 *
 * Pure, no imports: the server action and the client components both use it.
 */

/** The fields that make a voice: what a page is assigned. */
export interface VoiceIdentity {
  name: string
  key?: string
  voice?: number
  clef?: string
  /** The part of a flex set ("3", "super", "solo 1"), see lib/flex-parts.ts. */
  part?: string
}

/** `voiceNameId` → the member's name for that voice. */
export type VoiceNames = Readonly<Record<string, string>>

export const VOICE_NAME_MAX_LENGTH = 120

/** "percussion||1|", "trumpet|B♭|2|", "euphonium||0|bass", and in a flex set
 *  "horn|F|1||3". The part is there only when set, so the id of any other
 *  voice is what it always was. */
export function voiceNameId(v: VoiceIdentity): string {
  return [v.name, v.key ?? "", v.voice ?? 1, v.clef ?? "", ...(v.part ? [v.part] : [])].join("|")
}

/** Narrow a stored `note_sets.voice_names` value, dropping anything malformed. */
export function readVoiceNames(value: unknown): VoiceNames {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [id, name] of Object.entries(value)) {
    if (typeof name === "string" && name.trim()) out[id] = name
  }
  return out
}

/** Trim and collapse spaces. Empty means "back to the detected name": null. */
export function normalizeVoiceName(input: string): string | null {
  const name = input.replace(/\s+/g, " ").trim()
  return name ? name.slice(0, VOICE_NAME_MAX_LENGTH) : null
}

/** The member's name for this voice, or null when it has none. */
export function customVoiceName(names: VoiceNames, v: VoiceIdentity): string | null {
  return names[voiceNameId(v)] ?? null
}

/** The `voiceNameId` read back into its fields; null when it is not one. */
export function parseVoiceNameId(id: string): { name: string; key: string; voice: number; clef?: string; part?: string } | null {
  const parts = id.split("|")
  if (parts.length < 4 || parts.length > 5 || !parts[0]) return null
  const voice = Number(parts[2])
  if (!Number.isInteger(voice)) return null
  return { name: parts[0], key: parts[1], voice, ...(parts[3] ? { clef: parts[3] } : {}), ...(parts[4] ? { part: parts[4] } : {}) }
}

/**
 * Voices a member merged into another voice of the set ("Flytt sidene dit"),
 * stored on `note_sets.merged_voices` as `{ [voiceNameId]: voiceNameId of the
 * voice it went into }`. The merged voice's expected entry is dropped, so the
 * overview row it came from does not come back as missing after a
 * re-analysis.
 */
export type MergedVoices = Readonly<Record<string, string>>

/** Narrow a stored `note_sets.merged_voices` value, dropping anything malformed. */
export function readMergedVoices(value: unknown): MergedVoices {
  return readVoiceNames(value)
}

/**
 * The voices that merging `voice` removes from the set: itself, and the other
 * voices on its overview line ("1st & 2nd Horns" is one row, so it goes as
 * one). Only an overview entry shares a row; a variant has its own.
 */
export function voicesOfRow(
  expected: ReadonlyArray<VoiceIdentity & { raw?: string; source?: string }>,
  voice: VoiceIdentity,
): string[] {
  const id = voiceNameId(voice)
  const entry = expected.find((e) => voiceNameId(e) === id)
  if (!entry || (entry.source ?? "overview") !== "overview") return [id]
  const line = expected.filter(
    (e) =>
      (e.source ?? "overview") === "overview" &&
      e.name === entry.name &&
      (e.key ?? "") === (entry.key ?? "") &&
      (e.clef ?? "") === (entry.clef ?? "") &&
      (e.raw ?? "") === (entry.raw ?? ""),
  )
  return [...new Set(line.map(voiceNameId))]
}

/** The set's expected voices without the ones merged into another voice. */
export function dropMergedVoices<T extends VoiceIdentity>(expected: T[] | null, merged: MergedVoices): T[] | null {
  if (!expected) return expected
  if (Object.keys(merged).length === 0) return expected
  return expected.filter((e) => !(voiceNameId(e) in merged))
}
