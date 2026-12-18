import { createHash } from "node:crypto"
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import type { ImageType } from "@notegruva/core"
import type { ExtractStageOutput } from "@notegruva/core/pipeline"
import type { AnalyzeFileInput, PageOrderHints } from "@notegruva/core/pipeline/stages/analyze-stage"
import { classifyStoredPages } from "@notegruva/core/pipeline/stages/analyze-stage"
import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import type { AssignedInstrument } from "@/app/_components/types"
import { voiceGroupOf } from "@/lib/custom-voice"
import { customVoiceName, parseVoiceNameId, readMergedVoices, readVoiceNames, voiceNameId } from "@/lib/voice-names"
import { sharedVoiceHeading } from "@/lib/voice-heading"
import { isSyncLocked } from "@/lib/sync-lock"

const eligible = and(
  eq(files.status, "done"),
  isNull(files.pageCategory),
  isNull(files.assignedInstrument),
  sql`${files.pageCategorySource} is distinct from 'manual'`,
  sql`${files.assignedInstrumentSource} is distinct from 'manual'`,
  isNull(files.duplicateOfId),
  isNull(files.ignoredAt),
  isNull(files.rescanRequestedAt),
  isNull(files.pageApprovedAt),
  isNull(files.voiceUnassignedAt),
  isNull(files.imageEditedAt),
)

export interface VoiceSuggestion {
  fileId: string
  name: string
  voice: string
  token: string
}

export type VoiceSuggestionChoice = Pick<VoiceSuggestion, "fileId" | "token">

interface PlannedSuggestion {
  view: VoiceSuggestion
  pageVersion: string
  instrument: AssignedInstrument
  pageOrder?: PageOrderHints
}

const setWhere = (noteSetId: string, orgId: string) => and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId))

function readyForVoiceReview(set: Pick<typeof noteSets.$inferSelect, "pipelineStatus" | "externalIngestStatus"> | undefined) {
  return set?.pipelineStatus === "done" && !isSyncLocked(set.externalIngestStatus)
}

/** All done pages provide context. Only unassigned pages can become suggestions. */
export async function planVoiceSuggestions(noteSetId: string, orgId: string): Promise<PlannedSuggestion[] | null> {
  const set = await db.query.noteSets.findFirst({
    where: setWhere(noteSetId, orgId),
    columns: { pipelineStatus: true, externalIngestStatus: true, mergedVoices: true, voiceNames: true },
  })
  if (!set || !readyForVoiceReview(set)) return null

  const pages = await db
    .select({
      id: files.id,
      originalName: files.originalName,
      sourceId: files.sourceId,
      sourcePageNumber: files.sourcePageNumber,
      imageType: sql<ImageType | null>`${files.cleanAnalysis}->>'imageType'`,
      assignedInstrument: files.assignedInstrument,
      assignedInstrumentSource: files.assignedInstrumentSource,
      pageCategory: files.pageCategory,
      version: sql<string>`${files.updatedAt}::text`,
      eligible: sql<boolean>`(${eligible})`,
    })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), eq(files.status, "done"), isNull(files.ignoredAt), isNull(files.duplicateOfId)))
    .orderBy(asc(files.sortOrder), asc(files.createdAt), asc(files.id))
  if (!pages.some((p) => p.eligible)) return []

  const extracts = await db
    .selectDistinctOn([stageRuns.fileId], {
      fileId: stageRuns.fileId,
      id: stageRuns.id,
      version: sql<string>`${stageRuns.updatedAt}::text`,
      result: sql<Partial<ExtractStageOutput> | null>`${stageRuns.result} - 'marginLines' - 'musicRegions'`,
    })
    .from(stageRuns)
    .where(and(
      eq(stageRuns.noteSetId, noteSetId),
      inArray(stageRuns.fileId, pages.map((p) => p.id)),
      eq(stageRuns.stage, "extract"),
      eq(stageRuns.status, "done"),
      isNotNull(stageRuns.result),
    ))
    .orderBy(asc(stageRuns.fileId), desc(stageRuns.updatedAt), desc(stageRuns.id))

  const extracted = new Map(extracts.map((row) => [row.fileId, row]))
  const candidates = new Map(pages.filter((p) => p.eligible).map((p) => [p.id, p]))
  const input: AnalyzeFileInput[] = pages.flatMap((p) => {
    const read = extracted.get(p.id)?.result
    if (!read) return []
    const placed = p.assignedInstrumentSource === "manual" && p.pageCategory === "instrument"
      ? p.assignedInstrument as AnalyzeFileInput["placedOn"] : undefined

    return [{
      fileId: p.id,
      ocrText: read.ocrText ?? "",
      lines: read.lines ?? [],
      rawLines: read.rawLines,
      pageHeight: read.pageHeight ?? 0,
      detectedClef: read.detectedClef,
      turnedLines: read.turnedLines,
      isDuplicate: false,
      imageHash: read.imageHash,
      imageType: p.imageType ?? undefined,
      sheet: p.sourceId && p.sourcePageNumber !== null && !/ \(del \d+\)$/.test(p.originalName)
        ? { sourceId: p.sourceId, pageNumber: p.sourcePageNumber } : undefined,
      placedOn: placed?.name ? placed : undefined,
    }]
  })
  const classification = await classifyStoredPages({ files: input })
  const names = readVoiceNames(set.voiceNames)
  const merged = readMergedVoices(set.mergedVoices)
  return classification.flatMap((p) => {
    const file = candidates.get(p.fileId)
    const extract = extracted.get(p.fileId)
    if (!file || !extract || p.pageType !== "instrument" || !p.instrument) return []
    const instrument: AssignedInstrument = {
      name: p.instrument, key: p.key, voice: p.voice, group: p.group,
      clef: p.clef, label: p.label, part: p.part, pageIndex: p.pageIndex,
    }
    const targetId = merged[voiceNameId(instrument)]
    if (targetId) {
      const target = parseVoiceNameId(targetId)
      if (!target || merged[targetId]) return []
      Object.assign(instrument, {
        ...target, group: voiceGroupOf(target), clef: target.clef, label: undefined, part: target.part,
      })
    }

    const voice = customVoiceName(names, instrument) ?? sharedVoiceHeading(instrument)
    const token = createHash("sha256")
      .update(JSON.stringify([file.id, file.version, extract.id, extract.version, instrument, p.pageOrder, voice]))
      .digest("hex")
    return [{
      view: { fileId: p.fileId, name: file.originalName, voice, token },
      pageVersion: file.version,
      instrument,
      pageOrder: p.pageOrder,
    }]
  })
}

/** Apply only the chosen proposals that still match the current analysis. */
export async function saveVoiceSuggestions(noteSetId: string, orgId: string, choices: readonly VoiceSuggestionChoice[]) {
  const plan = await planVoiceSuggestions(noteSetId, orgId)
  if (!plan) return null
  const selected = new Map(choices.map((c) => [c.fileId, c.token]))
  return db.transaction(async (tx) => {
    const [set] = await tx.select({
      pipelineStatus: noteSets.pipelineStatus,
      externalIngestStatus: noteSets.externalIngestStatus,
    }).from(noteSets).where(setWhere(noteSetId, orgId)).for("update")
    if (!readyForVoiceReview(set)) return null

    const now = new Date()
    const saved: { fileId: string; instrument: AssignedInstrument }[] = []
    for (const p of plan) {
      if (selected.get(p.view.fileId) !== p.view.token) continue
      const updated = await tx.update(files).set({
        pageCategory: "instrument",
        pageCategorySource: "manual",
        assignedInstrument: p.instrument,
        assignedInstrumentSource: "manual",
        cleanAnalysis: sql`case when jsonb_typeof(${files.cleanAnalysis}) = 'object' then ${files.cleanAnalysis} else '{}'::jsonb end
          || jsonb_build_object('pageOrder', ${JSON.stringify(p.pageOrder ?? {})}::jsonb)`,
        updatedAt: now,
      }).where(and(
        eq(files.id, p.view.fileId),
        eq(files.noteSetId, noteSetId),
        eligible,
        sql`${files.updatedAt}::text = ${p.pageVersion}`,
      )).returning({ id: files.id })
      if (updated.length > 0) saved.push({ fileId: p.view.fileId, instrument: p.instrument })
    }
    return { saved, skipped: selected.size - saved.length }
  })
}
