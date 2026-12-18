/**
 * Flex sets (docs/spec/processing-pipeline.md, *Flex sets*): what the web app
 * does with the part number the analyze stage found on a sheet. Pure; the
 * database side is in run-analyze.ts.
 */
import { flexPartNumber, readFlexPart } from "@notegruva/parser"
import { parseVoiceNameId, voiceNameId, type VoiceIdentity } from "@/lib/voice-names"

/** A page with the voice it is on. */
export interface PartPage {
  fileId: string
  /** `label` is the printed or typed name of a voice made by hand. */
  voice: VoiceIdentity & { label?: string }
  /** What analysis read on the page itself. Only needed on a page a person
   *  placed, whose voice was stored before parts were. */
  read?: { name: string; part?: string }
}

const withoutPart = ({ name, key, voice, clef }: VoiceIdentity): string => voiceNameId({ name, key, voice, clef })

/**
 * The part of each page that has none, as `{ fileId: part }`.
 *
 * A page a person placed takes the part in the voice's own name ("1 in Bb",
 * typed with "Ny stemme"), else the part printed on it, when they put it on the
 * instrument the page names. The later pages of a part often leave the number
 * out: such a page takes the part of the other pages with the same voice, when
 * those all have the same one.
 */
export function missingPageParts(pages: readonly PartPage[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const { fileId, voice, read } of pages) {
    if (voice.part) continue
    const part = readFlexPart([voice.label ?? ""]) ?? (read?.name === voice.name ? read.part : undefined)
    if (part) found.set(fileId, part)
  }
  const partsOf = new Map<string, Set<string>>()
  for (const { fileId, voice } of pages) {
    const part = voice.part ?? found.get(fileId)
    if (!part) continue
    const id = withoutPart(voice)
    partsOf.set(id, (partsOf.get(id) ?? new Set()).add(part))
  }
  for (const { fileId, voice } of pages) {
    if (voice.part || found.has(fileId)) continue
    const parts = partsOf.get(withoutPart(voice))
    if (parts?.size === 1) for (const part of parts) found.set(fileId, part)
  }
  return found
}

/**
 * The new id of each voice a person renamed or merged before its pages had a
 * part, as `{ old id: id with the part }`. Only when exactly one part has the
 * voice and no page is left on it without one: with two, nobody can tell which
 * of them the person meant.
 */
export function voiceIdsWithPart(voices: readonly VoiceIdentity[]): Map<string, string> {
  const idsOf = new Map<string, Set<string>>()
  for (const v of voices) idsOf.set(withoutPart(v), (idsOf.get(withoutPart(v)) ?? new Set()).add(voiceNameId(v)))
  return new Map(
    [...idsOf].flatMap(([plain, ids]) => {
      const [id] = ids
      return ids.size === 1 && id !== plain ? [[plain, id] as const] : []
    }),
  )
}

/** Stored renames or merges with their voice ids moved by `voiceIdsWithPart`.
 *  A name already stored for the new id is kept. */
export function moveVoiceIds(stored: Readonly<Record<string, string>>, moved: ReadonlyMap<string, string>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [id, value] of Object.entries(stored)) {
    const to = moved.get(id)
    if (!to) next[id] = value
    else if (!(to in stored)) next[to] = value
  }
  return next
}

/** A merge also points at a voice, so its target moves too. */
export function moveMergedIds(stored: Readonly<Record<string, string>>, moved: ReadonlyMap<string, string>): Record<string, string> {
  const next = moveVoiceIds(stored, moved)
  return Object.fromEntries(
    Object.entries(next).map(([id, target]) => [id, (parseVoiceNameId(target) && moved.get(target)) || target]),
  )
}

/**
 * The part numbers no sheet in the set has. The parts run from 1 to the
 * highest number on a sheet, or to the number a score or an info sheet names
 * (`listed`). Empty when no sheet has a part.
 */
export function missingPartNumbers(
  parts: ReadonlyArray<string | undefined>,
  listed: ReadonlyArray<number | undefined>,
): number[] {
  if (!parts.some(Boolean)) return []
  const have = new Set(parts.flatMap((p) => (p ? (flexPartNumber(p) ?? []) : [])))
  const last = Math.max(0, ...have, ...listed.map((n) => n ?? 0))
  return Array.from({ length: last }, (_, i) => i + 1).filter((n) => !have.has(n))
}
