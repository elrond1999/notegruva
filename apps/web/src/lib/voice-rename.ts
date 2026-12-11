/**
 * "Gi stemmen nytt navn": store a member's name for one voice of a set and log
 * the rename as parser feedback. See lib/voice-names.ts for the shape and
 * docs/spec.md, *Renamed voices*.
 */
import { db } from "@/db/index"
import { files, noteSets, voiceNameCorrections } from "@/db/schema"
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm"
import { voiceGroupOf } from "@/lib/custom-voice"
import { createId } from "@/lib/ids"
import { loadStoredCustomVoice } from "@/lib/voice-create"
import {
  normalizeVoiceName,
  readVoiceNames,
  voiceNameId,
  voicesOfRow,
  type VoiceIdentity,
  type VoiceNames,
} from "@/lib/voice-names"

export interface VoiceRename {
  orgId: string
  noteSetId: string
  instrument: VoiceIdentity & { group?: string }
  /** What the voice's pages are assigned, when it differs from `instrument`
   *  (a page matched to the overview row by name and voice only). The name is
   *  stored under these too, so Styreportalen, which looks a page up by its
   *  own assignment, uses it. */
  pageVoices?: ReadonlyArray<VoiceIdentity>
  /** What the member typed; empty resets the voice to `detectedName`. */
  name: string
  /** The heading Notegruva shows without a rename. */
  detectedName: string
  overviewRaw: string | null
}

/**
 * Save the rename and log it. Returns the stored name (null after a reset).
 * A no-op edit (same name as now) writes nothing, so the log only holds real
 * corrections. A name equal to the detected one counts as a reset.
 */
export async function saveVoiceName(r: VoiceRename): Promise<string | null> {
  const id = voiceNameId(r.instrument)
  const ids = [...new Set([id, ...(r.pageVoices ?? []).map(voiceNameId)])]
  const typed = normalizeVoiceName(r.name)
  const next = typed === normalizeVoiceName(r.detectedName) ? null : typed

  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, r.noteSetId), eq(noteSets.orgId, r.orgId)),
    columns: { voiceNames: true },
  })
  if (!set) return null
  const current = readVoiceNames(set.voiceNames)[id] ?? null
  if (current === next) return next

  // jsonb `||` / `-` in one statement, so two renames of different voices at
  // once cannot overwrite each other.
  await db
    .update(noteSets)
    .set({
      voiceNames:
        next === null
          ? sql`NULLIF(COALESCE(${noteSets.voiceNames}, '{}'::jsonb) - ARRAY[${sql.join(
              ids.map((i) => sql`${i}`),
              sql`, `,
            )}]::text[], '{}'::jsonb)`
          : sql`COALESCE(${noteSets.voiceNames}, '{}'::jsonb) || ${JSON.stringify(
              Object.fromEntries(ids.map((i) => [i, next])),
            )}::jsonb`,
      updatedAt: new Date(),
    })
    .where(and(eq(noteSets.id, r.noteSetId), eq(noteSets.orgId, r.orgId)))

  await db.insert(voiceNameCorrections).values({
    id: createId(),
    orgId: r.orgId,
    noteSetId: r.noteSetId,
    voiceId: id,
    instrument: {
      name: r.instrument.name,
      key: r.instrument.key ?? "",
      voice: r.instrument.voice ?? 1,
      ...(r.instrument.clef ? { clef: r.instrument.clef } : {}),
      ...(r.instrument.part ? { part: r.instrument.part } : {}),
      ...(r.instrument.group ? { group: r.instrument.group } : {}),
    },
    detectedName: r.detectedName,
    overviewRaw: r.overviewRaw || null,
    previousName: current ?? r.detectedName,
    newName: next,
  })
  return next
}

/** The renames in the org's other sets, for `suggestLibraryNames`. */
export async function otherSetsVoiceNames(orgId: string, noteSetId: string): Promise<VoiceNames[]> {
  const rows = await db
    .select({ voiceNames: noteSets.voiceNames })
    .from(noteSets)
    .where(and(eq(noteSets.orgId, orgId), ne(noteSets.id, noteSetId), isNotNull(noteSets.voiceNames)))
  return rows.map((r) => readVoiceNames(r.voiceNames))
}

export interface VoiceMerge {
  orgId: string
  noteSetId: string
  /** The voice being renamed, which turned out to be `target`. */
  instrument: VoiceIdentity & { group?: string }
  /** Its pages' own voices, as for a rename: their renames are dropped too. */
  pageVoices?: ReadonlyArray<VoiceIdentity>
  /** The voice's pages. Only pages of this set move. */
  fileIds: ReadonlyArray<string>
  target: VoiceIdentity
  /** The name the target voice shows. */
  targetName: string
  detectedName: string
  overviewRaw: string | null
}

/**
 * "Flytt sidene dit": the renamed voice is another voice of the set, so move
 * its pages there (a manual assignment, like a drag), drop its rename, and
 * remember the merge so its expected entry stays out of the voice list after
 * a re-analysis. Logged like a rename, with `merged_into`. Returns how many
 * pages moved.
 */
export async function mergeVoice(m: VoiceMerge): Promise<number> {
  const id = voiceNameId(m.instrument)
  const targetId = voiceNameId(m.target)
  if (id === targetId) return 0
  const ids = [...new Set([id, ...(m.pageVoices ?? []).map(voiceNameId)])].filter((i) => i !== targetId)

  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, m.noteSetId), eq(noteSets.orgId, m.orgId)),
    columns: { voiceNames: true, expectedInstruments: true },
  })
  if (!set) return 0
  const expected = Array.isArray(set.expectedInstruments) ? (set.expectedInstruments as VoiceIdentity[]) : []
  const merged = Object.fromEntries(voicesOfRow(expected, m.instrument).map((v) => [v, targetId]))
  delete merged[targetId]
  const previousName = readVoiceNames(set.voiceNames)[id] ?? m.detectedName

  const custom = await loadStoredCustomVoice(m.noteSetId, m.target)
  const target = {
    name: m.target.name,
    key: m.target.key ?? "",
    voice: m.target.voice ?? 1,
    ...(m.target.clef ? { clef: m.target.clef } : {}),
    ...(m.target.part ? { part: m.target.part } : {}),
    // A hand-made target keeps the label and section stored for it.
    ...(custom?.label ? { label: custom.label } : {}),
    group: voiceGroupOf({ name: m.target.name, group: custom?.group }),
  }

  const moved = await db.transaction(async (tx) => {
    const rows =
      m.fileIds.length === 0
        ? []
        : await tx
            .update(files)
            .set({
              // Keep each page's place in the part ("- 2").
              assignedInstrument: sql`${JSON.stringify(target)}::jsonb || jsonb_strip_nulls(jsonb_build_object('pageIndex', ${files.assignedInstrument}->'pageIndex'))`,
              assignedInstrumentSource: "manual",
              // A dragged place was a place in the old voice's row (lib/page-order.ts).
              cleanAnalysis: sql`${files.cleanAnalysis} #- '{pageOrder,manual}'`,
              pageCategory: "instrument",
              updatedAt: new Date(),
            })
            .where(and(eq(files.noteSetId, m.noteSetId), inArray(files.id, [...m.fileIds])))
            .returning({ id: files.id })

    await tx
      .update(noteSets)
      .set({
        voiceNames: sql`NULLIF(COALESCE(${noteSets.voiceNames}, '{}'::jsonb) - ARRAY[${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )}]::text[], '{}'::jsonb)`,
        // The target is a voice again if it was merged away before.
        mergedVoices: sql`(COALESCE(${noteSets.mergedVoices}, '{}'::jsonb) - ${targetId}::text) || ${JSON.stringify(merged)}::jsonb`,
        updatedAt: new Date(),
      })
      .where(and(eq(noteSets.id, m.noteSetId), eq(noteSets.orgId, m.orgId)))

    await tx.insert(voiceNameCorrections).values({
      id: createId(),
      orgId: m.orgId,
      noteSetId: m.noteSetId,
      voiceId: id,
      instrument: {
        name: m.instrument.name,
        key: m.instrument.key ?? "",
        voice: m.instrument.voice ?? 1,
        ...(m.instrument.clef ? { clef: m.instrument.clef } : {}),
        ...(m.instrument.part ? { part: m.instrument.part } : {}),
        ...(m.instrument.group ? { group: m.instrument.group } : {}),
      },
      detectedName: m.detectedName,
      overviewRaw: m.overviewRaw || null,
      previousName,
      newName: normalizeVoiceName(m.targetName),
      mergedInto: targetId,
    })
    return rows.length
  })
  return moved
}
