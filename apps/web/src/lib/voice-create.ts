/**
 * "Ny stemme": put a page on a voice a person names, making the voice when
 * the set has none like it. The naming rule is the pure `resolveNewVoice`
 * (lib/custom-voice.ts); this file reads the set, writes the result and logs
 * it. See docs/spec.md, *Voices made by hand*.
 */
import { db } from "@/db/index"
import { files, noteSets, stageRuns, voiceNameCorrections } from "@/db/schema"
import { and, eq, sql } from "drizzle-orm"
import {
  isCustomVoice,
  resolveNewVoice,
  storedCustomVoice,
  topOcrLines,
  voiceGroupOf,
  type NewVoiceInstrument,
} from "@/lib/custom-voice"
import { withoutManualVoice, type ExpectedInstrument } from "@/lib/expected-variants"
import { createId } from "@/lib/ids"
import { readVoiceNames, voiceNameId, type VoiceIdentity } from "@/lib/voice-names"
import type { SetVoice } from "@/lib/voice-similar"
import { loadVoiceValidation } from "@/lib/voice-summary"

type StoredVoice = VoiceIdentity & { label?: string; group?: string }

/**
 * Every voice of the set under each text its row can show: the member's
 * rename, the heading, and the overview's own line.
 */
export async function loadSetVoices(noteSetId: string): Promise<SetVoice[]> {
  const [validation, set] = await Promise.all([
    loadVoiceValidation(noteSetId),
    db.query.noteSets.findFirst({ where: eq(noteSets.id, noteSetId), columns: { voiceNames: true } }),
  ])
  if (!validation) return []
  const renamed = readVoiceNames(set?.voiceNames)
  return validation.sections.flatMap((s) =>
    s.rows.flatMap((row) =>
      (row.voices ?? [row.instrument.voice]).flatMap((voice) => {
        const instrument = { ...row.instrument, voice }
        const texts = [renamed[voiceNameId(row.instrument)], row.label, row.raw].filter((t): t is string => !!t?.trim())
        return [...new Set(texts)].map((heading) => ({ instrument, heading }))
      }),
    ),
  )
}

/**
 * The label and section a custom voice of the set is stored with: from the
 * expected list, else from a page already on the voice. Null for a voice the
 * parser knows.
 */
export async function loadStoredCustomVoice(
  noteSetId: string,
  voice: VoiceIdentity,
): Promise<ReturnType<typeof storedCustomVoice>> {
  if (!isCustomVoice(voice)) return null
  const set = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, noteSetId),
    columns: { expectedInstruments: true },
  })
  const expected = Array.isArray(set?.expectedInstruments) ? (set.expectedInstruments as StoredVoice[]) : []
  const fromList = storedCustomVoice(voice, expected)
  if (fromList?.label) return fromList
  const pages = await db
    .select({ assignedInstrument: files.assignedInstrument })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), sql`${files.assignedInstrument}->>'name' = ${voice.name}`))
  return storedCustomVoice(voice, [...expected, ...pages.map((p) => p.assignedInstrument as StoredVoice | null)]) ?? fromList
}

export interface CreateVoiceInput {
  orgId: string
  noteSetId: string
  fileId: string
  /** What the person typed. */
  name: string
  /** The section they chose; needed for a name the parser does not know. */
  group?: string | null
  /** "Lag som egen stemme": see `resolveNewVoice`. */
  asTyped?: boolean
}

export type CreateVoiceResult =
  | { ok: true; kind: "existing" | "known" | "custom"; instrument: NewVoiceInstrument }
  | { ok: false; reason: "name" | "group" | "not-found" }

/**
 * Resolve the typed name against the set, assign the page (a manual
 * assignment, like a drag), add a custom voice to the set's expected list
 * with source `manual` so its row stays with no pages and through a
 * re-analysis, and log the name with the page's top OCR lines.
 */
export async function createVoiceForPage(input: CreateVoiceInput): Promise<CreateVoiceResult> {
  const voices = await loadSetVoices(input.noteSetId)
  const resolved = resolveNewVoice({ name: input.name, group: input.group, voices, asTyped: input.asTyped })
  if (resolved.kind === "invalid") return { ok: false, reason: resolved.reason }

  const instrument = await assignedFor(input.noteSetId, resolved)
  const id = voiceNameId(instrument)
  const extract = await db.query.stageRuns.findFirst({
    where: and(eq(stageRuns.fileId, input.fileId), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")),
    columns: { result: true },
  })
  const pageText = topOcrLines(extract?.result, 5).join("\n")

  const assigned = await db.transaction(async (tx) => {
    const rows = await tx
      .update(files)
      .set({
        assignedInstrument: instrument,
        assignedInstrumentSource: "manual",
        pageCategory: "instrument",
        pageCategorySource: "manual",
        // On a voice again, so no longer "taken off its voice".
        voiceUnassignedAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(files.id, input.fileId), eq(files.noteSetId, input.noteSetId)))
      .returning({ id: files.id })
    if (rows.length === 0) return false

    const entry: ExpectedInstrument | null =
      resolved.kind === "custom"
        ? {
            name: instrument.name,
            key: "",
            voice: 1,
            group: resolved.instrument.group,
            raw: "",
            label: resolved.instrument.label,
            ...(instrument.part ? { part: instrument.part } : {}),
            source: "manual",
          }
        : null
    await tx
      .update(noteSets)
      .set({
        // One statement, so two people adding voices at once both land. A
        // voice already in the list (any source) is not added twice.
        ...(entry
          ? {
              expectedInstruments: sql`CASE
                WHEN jsonb_typeof(${noteSets.expectedInstruments}) = 'array' AND EXISTS (
                  SELECT 1 FROM jsonb_array_elements(${noteSets.expectedInstruments}) e
                  WHERE e->>'name' = ${entry.name}
                    AND COALESCE(e->>'key', '') = ''
                    AND COALESCE(e->>'voice', '1') = '1'
                    AND COALESCE(e->>'clef', '') = ''
                    AND COALESCE(e->>'part', '') = ${entry.part ?? ""}
                ) THEN ${noteSets.expectedInstruments}
                WHEN jsonb_typeof(${noteSets.expectedInstruments}) = 'array'
                  THEN ${noteSets.expectedInstruments} || ${JSON.stringify([entry])}::jsonb
                ELSE ${JSON.stringify([entry])}::jsonb
              END`,
            }
          : {}),
        // The voice is a voice again if it was merged away before.
        mergedVoices: sql`NULLIF(COALESCE(${noteSets.mergedVoices}, '{}'::jsonb) - ${id}::text, '{}'::jsonb)`,
        updatedAt: new Date(),
      })
      .where(and(eq(noteSets.id, input.noteSetId), eq(noteSets.orgId, input.orgId)))

    await tx.insert(voiceNameCorrections).values({
      id: createId(),
      orgId: input.orgId,
      noteSetId: input.noteSetId,
      voiceId: id,
      instrument: {
        name: instrument.name,
        key: instrument.key,
        voice: instrument.voice,
        ...(instrument.clef ? { clef: instrument.clef } : {}),
        ...(instrument.part ? { part: instrument.part } : {}),
        ...(instrument.group ? { group: instrument.group } : {}),
      },
      // The parser found no voice on the page, so there is no detected name.
      detectedName: "",
      overviewRaw: null,
      previousName: "",
      newName: input.name.replace(/\s+/g, " ").trim().slice(0, 200),
      createdAs: resolved.kind,
      pageText: pageText || null,
    })
    return true
  })
  if (!assigned) return { ok: false, reason: "not-found" }
  return { ok: true, kind: resolved.kind, instrument }
}

/** What the page is assigned for the resolved voice, section included. */
async function assignedFor(
  noteSetId: string,
  resolved: Exclude<ReturnType<typeof resolveNewVoice>, { kind: "invalid" }>,
): Promise<NewVoiceInstrument> {
  if (resolved.kind === "custom") return resolved.instrument
  if (resolved.kind === "known") {
    return { ...resolved.instrument, group: voiceGroupOf(resolved.instrument) }
  }
  const { name, key, voice, clef, part } = resolved.voice.instrument
  const label = (resolved.voice.instrument as StoredVoice).label?.trim().slice(0, 200)
  const custom = await loadStoredCustomVoice(noteSetId, resolved.voice.instrument)
  const shown = custom?.label ?? label
  return {
    name,
    key: key ?? "",
    voice: voice ?? 1,
    ...(clef ? { clef } : {}),
    ...(part ? { part } : {}),
    ...(shown ? { label: shown } : {}),
    group: voiceGroupOf({ name, group: custom?.group }),
  }
}

/**
 * Take a hand-made voice out of the set's voice list, with its rename. Only
 * the `manual` entry goes: pages still on the voice keep it and show as a
 * voice found on the pages. Returns false when the set has no such voice.
 */
export async function removeManualVoice(orgId: string, noteSetId: string, voice: VoiceIdentity): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [set] = await tx
      .select({ expectedInstruments: noteSets.expectedInstruments })
      .from(noteSets)
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
      .for("update")
    const expected = Array.isArray(set?.expectedInstruments) ? (set.expectedInstruments as ExpectedInstrument[]) : []
    const next = withoutManualVoice(expected, voice)
    if (next.length === expected.length) return false
    await tx
      .update(noteSets)
      .set({
        expectedInstruments: next.length > 0 ? next : null,
        voiceNames: sql`NULLIF(COALESCE(${noteSets.voiceNames}, '{}'::jsonb) - ${voiceNameId(voice)}::text, '{}'::jsonb)`,
        updatedAt: new Date(),
      })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
    return true
  })
}
