import { db } from "@/db/index"
import { saveAnalyzedMetadata } from "@/lib/typed-metadata"
import { files, stageRuns, noteSets } from "@/db/schema"
import { filenameTitle } from "@/lib/set-title"
import { and, eq, isNull, inArray, asc, or, sql } from "drizzle-orm"
import { executeAnalyzeStage } from "@notegruva/core/pipeline/stages/analyze-stage"
import { executeExtractStage } from "@notegruva/core/pipeline/stages/extract-stage"
import { edgeLines, type AnalyzeFileInput, type AnalyzeStageOutput } from "@notegruva/core/pipeline"
import type { OcrLine } from "@notegruva/core/pipeline"
import type { ImageType } from "@notegruva/core"
import {
  executeVoiceDedupeStage,
  type VoiceDedupeFileInput,
  type VoiceDedupePair,
} from "@notegruva/core/pipeline/stages/voice-dedupe-stage"
import { duplicateRoot } from "@/lib/page-verdict"
import { markedAtMs, settleMarkedPages, type PageCopy } from "@/lib/later-scan"
import { forgetHandOvers, handOverPlace } from "@/lib/hand-over"
import {
  executePieceClusterStage,
  type PieceClusterPageInput,
} from "@notegruva/core/pipeline/stages/piece-cluster-stage"
import type { SplitSuggestion } from "@/lib/split-suggestion"
import { pipelineLog, pipelineTimed, checkAborted } from "@/lib/pipeline-log"
import { logger } from "@/lib/log"
import { withOrgFeature } from "@/lib/org-features"
import { getStorage } from "@/lib/storage"
import { storedExtract } from "@/lib/stored-extract"
import { reconcileKeysWithinVoice } from "@/lib/key-consensus"
import { reconcileClefsWithinVoice } from "@/lib/clef-consensus"
import { refreshVoiceSummary } from "@/lib/voice-summary"
import {
  computeExpectedWithVariants,
  keepManualVoices,
  type ExpectedInstrument,
  type ScanInstrument,
} from "@/lib/expected-variants"
import type { Clef, InstrumentGroupKey, PageType, TurnedLine } from "@notegruva/parser"
import { hasVariableClef } from "@notegruva/parser"
import { voiceSlot } from "@/lib/voice-slot"
import { missingPageParts, moveMergedIds, moveVoiceIds, voiceIdsWithPart } from "@/lib/flex-parts"
import { parseVoiceNameId, readMergedVoices, readVoiceNames, voiceNameId } from "@/lib/voice-names"
import { isFirstPage } from "@/lib/page-order"
import { categoryRulesOutVoice, placedByHand } from "@/lib/voice-unassigned"

const log = logger("pipeline")

/** How `preparePageAndStore` names the parts cut from one page. */
const SPLIT_PAGE_NAME = / \(del \d+\)$/

/** `files.assigned_instrument` as stored. */
interface StoredInstrument {
  name?: string
  key?: string
  voice?: number
  clef?: Clef
  group?: InstrumentGroupKey
  label?: string
  part?: string
  pageIndex?: number
}

type PageCategory = "overview" | "instrument" | "cover" | "score"

function toPageCategory(pageType: PageType | null): PageCategory | null {
  if (pageType === "overview" || pageType === "score" || pageType === "instrument" || pageType === "cover") return pageType
  return null
}

/**
 * Persist analyze results to the files table and note set metadata.
 * Respects manual overrides — files with source="manual" are skipped.
 * A category a person set also decides whether the page may have a voice:
 * a cover, an overview, or a page taken off its voice gets none
 * (lib/voice-unassigned.ts).
 */
async function persistAnalyzeResults(
  noteSetId: string,
  output: AnalyzeStageOutput,
  duplicateFileIds: Set<string>,
  orgId: string,
): Promise<void> {
  // Find files with manual overrides to skip them
  const manualFiles = await db
    .select({
      id: files.id,
      pageCategory: files.pageCategory,
      pageCategorySource: files.pageCategorySource,
      assignedInstrumentSource: files.assignedInstrumentSource,
    })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        sql`(${files.pageCategorySource} = 'manual' OR ${files.assignedInstrumentSource} = 'manual')`,
      ),
    )

  const manualCategoryIds = new Set(
    manualFiles.filter((f) => f.pageCategorySource === "manual").map((f) => f.id),
  )
  const manualInstrumentIds = new Set(
    manualFiles.filter((f) => f.assignedInstrumentSource === "manual").map((f) => f.id),
  )
  // The page's text may still name a voice, but a person said the page is
  // something else. Storing the voice anyway kept the page out of its voice
  // row (that needs the "instrument" category) while key consensus, voice
  // dedupe and the expected list still counted it: a newer scan of the page
  // was hidden as its duplicate and the voice showed as missing.
  const noVoiceIds = new Set(manualFiles.filter(categoryRulesOutVoice).map((f) => f.id))

  // Update each file's page category and instrument assignment (skip duplicates)
  for (const page of output.pages) {
    if (duplicateFileIds.has(page.fileId)) continue
    const category = toPageCategory(page.pageType)

    if (!manualCategoryIds.has(page.fileId)) {
      await db
        .update(files)
        .set({
          pageCategory: category,
          pageCategorySource: category ? "auto" : null,
          updatedAt: new Date(),
        })
        .where(eq(files.id, page.fileId))
    }

    // What the page says about its place in its part (lib/page-order.ts).
    // It belongs to the page, not to its voice, so it is written also when
    // a person set the voice, and replaced on every run. The mark of an
    // order a person dragged the pages into is kept. The number of parts a
    // flex score or info sheet names goes with it (lib/flex-parts.ts).
    await db
      .update(files)
      .set({
        cleanAnalysis: sql`jsonb_set(${files.cleanAnalysis}, '{pageOrder}', ${JSON.stringify(page.pageOrder ?? {})}::jsonb || case when ${files.cleanAnalysis} #>> '{pageOrder,manual}' = 'true' then '{"manual":true}'::jsonb else '{}'::jsonb end) - 'flexPartCount'::text || ${JSON.stringify(page.partCount ? { flexPartCount: page.partCount } : {})}::jsonb`,
      })
      .where(and(eq(files.id, page.fileId), sql`jsonb_typeof(${files.cleanAnalysis}) = 'object'`))

    if (!manualInstrumentIds.has(page.fileId)) {
      const instrument =
        page.pageType === "instrument" && page.instrument && !noVoiceIds.has(page.fileId)
          ? {
            name: page.instrument,
            key: page.key,
            voice: page.voice,
            group: page.group,
            ...(page.label ? { label: page.label } : {}),
            ...(page.clef ? { clef: page.clef } : {}),
            ...(page.part ? { part: page.part } : {}),
            ...(page.pageIndex !== undefined ? { pageIndex: page.pageIndex } : {}),
          }
          : null
      await db
        .update(files)
        .set({
          assignedInstrument: instrument,
          assignedInstrumentSource: instrument ? "auto" : null,
          updatedAt: new Date(),
        })
        .where(eq(files.id, page.fileId))
    }
  }

  // Auto-set cover file: first file with category "cover" (by sortOrder, then
  // createdAt as a deterministic tie-breaker for the common case where all
  // files share sortOrder 0).
  const coverFile = await db
    .select({ id: files.id })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        eq(files.pageCategory, "cover"),
      ),
    )
    .orderBy(asc(files.sortOrder), asc(files.createdAt))
    .limit(1)
    .then((rows) => rows[0] ?? null)

  // Auto-set expected instruments from overview page(s). Variant and
  // scan-only entries are added later by `augmentExpectedWithScans` once
  // dedupe and key consensus have settled.
  const expectedInstruments: ExpectedInstrument[] = []

  if (output.overviewInstruments.length > 0) {
    for (const inst of output.overviewInstruments) {
      expectedInstruments.push({
        name: inst.name,
        key: inst.key,
        voice: inst.voice,
        group: inst.group,
        ...(inst.clef ? { clef: inst.clef } : {}),
        raw: inst.raw,
        ...(inst.label ? { label: inst.label } : {}),
        source: "overview",
      })
    }
  } else if (output.instruments.length > 0) {
    // No overview detected — fall back to per-page instruments as the
    // baseline. Tag as `scan-only` since there's no declared list to
    // validate against; nothing here is a "missing" candidate.
    for (const inst of output.instruments) {
      expectedInstruments.push({
        name: inst.name,
        key: inst.key,
        voice: inst.voice,
        group: inst.group,
        raw: "",
        source: "scan-only",
      })
    }
  }

  // Voices a person made by hand ("Ny stemme") are not in the overview and
  // may have no page, so nothing above finds them: carry them over.
  const before = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { expectedInstruments: true },
  })
  const withManual = keepManualVoices(
    expectedInstruments,
    Array.isArray(before?.expectedInstruments) ? (before.expectedInstruments as ExpectedInstrument[]) : [],
  )

  await db
    .update(noteSets)
    .set({
      coverFileId: coverFile?.id ?? null,
      expectedInstruments: withManual.length > 0 ? withManual : null,
      updatedAt: new Date(),
    })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
}

/**
 * Cross-file key and clef consensus within a voice (`clef-consensus.ts` for
 * the clef). Publishers sometimes drop the
 * key designator from page-2 running headers ("1st Alto Saxophone - 2"
 * instead of "1st Eb Alto Saxophone - 2"), so the parser stores an empty
 * key for that page and the two scans split into separate UI rows. Inherit
 * the key from a sibling page in the same voice so the rows merge.
 *
 * Runs after `persistAnalyzeResults` and before `runVoiceDedupe` so that
 * the within-voice dedupe sees the unified slot keys.
 */
async function applyKeyConsensus(noteSetId: string): Promise<number> {
  const rows = await db
    .select({
      id: files.id,
      assignedInstrument: files.assignedInstrument,
      assignedInstrumentSource: files.assignedInstrumentSource,
    })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
      ),
    )

  type StoredInst = {
    name?: string
    key?: string
    voice?: number
    clef?: Clef
    group?: string
    pageIndex?: number
  }

  const inputs = []
  for (const r of rows) {
    const inst = r.assignedInstrument as StoredInst | null
    if (!inst?.name) continue
    inputs.push({
      fileId: r.id,
      name: inst.name,
      key: inst.key ?? "",
      voice: inst.voice ?? 1,
      ...(inst.clef !== undefined ? { clef: inst.clef as string } : {}),
      isManual: r.assignedInstrumentSource === "manual",
    })
  }

  // Clef first: a baritone or euphonium page 2 with no clef joins page 1's
  // voice, and the key consensus below then sees one voice.
  const changes = new Map<string, { key?: string; clef?: Clef }>()
  for (const u of reconcileClefsWithinVoice(inputs, hasVariableClef)) {
    changes.set(u.fileId, { clef: u.newClef })
  }
  const withClefs = inputs.map((i) => {
    const clef = changes.get(i.fileId)?.clef
    return clef ? { ...i, clef } : i
  })
  for (const u of reconcileKeysWithinVoice(withClefs)) {
    changes.set(u.fileId, { ...changes.get(u.fileId), key: u.newKey })
  }
  for (const [fileId, change] of changes) {
    const row = rows.find((r) => r.id === fileId)
    if (!row) continue
    const inst = row.assignedInstrument as StoredInst | null
    if (!inst) continue
    await db
      .update(files)
      .set({
        assignedInstrument: { ...inst, ...change },
        updatedAt: new Date(),
      })
      .where(eq(files.id, fileId))
  }
  return changes.size
}

/**
 * Finish the parts of a flex set (lib/flex-parts.ts): give a page with no part
 * number the part of its voice, and let the names and merges a person gave the
 * voices follow them to their new ids. Any other set is left as it is.
 *
 * Runs after `applyKeyConsensus`, since a voice is known by its key too, and
 * before `runVoiceDedupe`, so a later page is compared with its own part.
 */
async function applyFlexPageParts(noteSetId: string, orgId: string, output: AnalyzeStageOutput): Promise<void> {
  if (!output.isFlex) return
  const readById = new Map(output.pages.map((p) => [p.fileId, p]))
  const rows = await db
    .select({
      id: files.id,
      assignedInstrument: files.assignedInstrument,
      assignedInstrumentSource: files.assignedInstrumentSource,
    })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), isNull(files.duplicateOfId), isNull(files.ignoredAt)))
  const pages = rows.flatMap((r) => {
    const inst = r.assignedInstrument as StoredInstrument | null
    if (!inst?.name) return []
    const read = r.assignedInstrumentSource === "manual" ? readById.get(r.id) : undefined
    return [{ fileId: r.id, voice: { ...inst, name: inst.name }, ...(read ? { read: { name: read.instrument, part: read.part } } : {}) }]
  })

  const found = missingPageParts(pages)
  for (const [fileId, part] of found) {
    await db
      .update(files)
      .set({
        assignedInstrument: sql`${files.assignedInstrument} || ${JSON.stringify({ part })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(files.id, fileId))
  }
  if (found.size > 0) pipelineLog("analyze", noteSetId, "flex parts filled on later pages", { count: found.size })

  const moved = voiceIdsWithPart(pages.map((p) => ({ ...p.voice, part: p.voice.part ?? found.get(p.fileId) })))
  const where = and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId))
  const set = await db.query.noteSets.findFirst({ where, columns: { voiceNames: true, mergedVoices: true, expectedInstruments: true } })
  if (!set || moved.size === 0) return
  // A voice made by hand has its own line in the list, so that gets the part
  // too. The other lines are rebuilt from the pages (augmentExpectedWithScans).
  const expected = ((set.expectedInstruments as ExpectedInstrument[] | null) ?? []).map((e) => {
    const part = e.source === "manual" ? parseVoiceNameId(moved.get(voiceNameId(e)) ?? "")?.part : undefined
    return part ? { ...e, part } : e
  })
  await db
    .update(noteSets)
    .set({
      ...(set.expectedInstruments ? { expectedInstruments: expected } : {}),
      ...(set.voiceNames ? { voiceNames: moveVoiceIds(readVoiceNames(set.voiceNames), moved) } : {}),
      ...(set.mergedVoices ? { mergedVoices: moveMergedIds(readMergedVoices(set.mergedVoices), moved) } : {}),
      updatedAt: new Date(),
    })
    .where(where)
}

/**
 * Does the set look like more than one piece? A PDF or a drop can hold two
 * songs back to back (docs/use-cases.md, UC-6b). The piece-cluster stage
 * reads the pages in source order with what analysis just found on them:
 * the per-page title and arrangers, the voice slot, the OCR text and the
 * dHash. Thin DB wrapper around `executePieceClusterStage`.
 *
 * The suggestion is written to `note_sets.split_suggestion` every run (null
 * when the set looks like one piece), so the set's page can offer the split.
 * Returns the pieces' page ids when the suggestion stands, that is when the
 * director has not dismissed it, so voice-dedupe can run per piece; null
 * otherwise.
 */
async function detectPieceSplit(
  noteSetId: string,
  orgId: string,
  output: AnalyzeStageOutput,
  extractMap: Map<string, { ocrText: string; imageHash?: string }>,
): Promise<string[][] | null> {
  const rows = await db
    .select({
      id: files.id,
      sortOrder: files.sortOrder,
      createdAt: files.createdAt,
      pageCategory: files.pageCategory,
      assignedInstrument: files.assignedInstrument,
    })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        eq(files.status, "done"),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
      ),
    )

  const analyzed = new Map(output.pages.map((p) => [p.fileId, p]))
  const pages: PieceClusterPageInput[] = rows.map((r) => {
    const inst = r.assignedInstrument as StoredInstrument | null
    const page = analyzed.get(r.id)
    const extract = extractMap.get(r.id)
    return {
      fileId: r.id,
      sortOrder: r.sortOrder,
      createdAtMs: r.createdAt.getTime(),
      title: page?.title ?? "",
      pageType: r.pageCategory,
      arrangers: page?.arrangers ?? [],
      slot: inst?.name ? voiceSlot(inst) : null,
      ...(inst?.group ? { group: inst.group as InstrumentGroupKey } : {}),
      ...(inst?.pageIndex !== undefined ? { pageIndex: inst.pageIndex } : {}),
      ocrText: extract?.ocrText ?? "",
      ...(extract?.imageHash ? { imageHash: extract.imageHash } : {}),
    }
  })

  const { pieces, boundaries } = executePieceClusterStage({ pages })
  const suggestion: SplitSuggestion | null =
    pieces.length > 0 ? { pieces, detectedAt: new Date().toISOString() } : null

  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { splitSuggestionDismissedAt: true },
  })
  await db
    .update(noteSets)
    .set({ splitSuggestion: suggestion, updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  if (!suggestion) return null
  pipelineLog("analyze", noteSetId, "set looks like more than one piece", {
    pieces: pieces.map((p) => ({ title: p.titleGuess, pages: p.fileIds.length, confidence: p.confidence })),
    boundaries: boundaries.map((b) => b.evidence),
    dismissed: noteSet?.splitSuggestionDismissedAt != null,
  })
  if (noteSet?.splitSuggestionDismissedAt) return null
  return pieces.map((p) => p.fileIds)
}

/**
 * Post-analyze dedupe pass within each (name, key, voice) slot. Scans that
 * share a voice already have semantic alignment, so OCR-wobble variants can
 * safely be merged at a much looser threshold than the global dedupe stage
 * allows. Thin DB wrapper around `executeVoiceDedupeStage`.
 *
 * With `clusters` (the pieces a standing split suggestion found), the slot
 * is scoped to the piece: the second piece's "1st Trumpet" is a voice of
 * its own, not a duplicate of the first piece's, until the director splits
 * the set or dismisses the suggestion.
 */
async function runVoiceDedupe(noteSetId: string, clusters: string[][] | null): Promise<number> {
  const clusterOf = new Map<string, number>()
  clusters?.forEach((ids, i) => ids.forEach((id) => clusterOf.set(id, i)))
  const rows = await db
    .select({
      id: files.id,
      assignedInstrument: files.assignedInstrument,
      sortOrder: files.sortOrder,
      createdAt: files.createdAt,
      scanCut: files.scanCut,
      pencilMarks: files.pencilMarks,
      pageApprovedAt: files.pageApprovedAt,
      rescanRequestedAt: files.rescanRequestedAt,
      pageCategory: files.pageCategory,
      pageCategorySource: files.pageCategorySource,
      voiceUnassignedAt: files.voiceUnassignedAt,
      assignedInstrumentSource: files.assignedInstrumentSource,
      cleanAnalysis: files.cleanAnalysis,
    })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
      ),
    )

  const candidates: Array<{
    id: string
    slot: string
    scanCut: boolean
    placedByHand: boolean
    pencil?: number
    approvedAtMs?: number
    sortOrder: number
    createdAtMs: number
    pageIndex?: number
    firstPage: boolean
    clef?: Clef
  }> = []
  for (const r of rows) {
    const inst = r.assignedInstrument as StoredInstrument | null
    if (!inst?.name) continue
    const cluster = clusterOf.get(r.id)
    candidates.push({
      id: r.id,
      slot: cluster === undefined ? voiceSlot(inst) : `${cluster}|${voiceSlot(inst)}`,
      scanCut: r.scanCut != null,
      placedByHand: placedByHand(r),
      ...(r.pencilMarks != null ? { pencil: r.pencilMarks } : {}),
      ...(r.pageApprovedAt ? { approvedAtMs: r.pageApprovedAt.getTime() } : {}),
      sortOrder: r.sortOrder,
      createdAtMs: r.createdAt.getTime(),
      ...(inst.pageIndex !== undefined ? { pageIndex: inst.pageIndex } : {}),
      firstPage: isFirstPage(r.cleanAnalysis),
      ...(inst.clef !== undefined ? { clef: inst.clef } : {}),
    })
  }

  if (candidates.length === 0) return 0

  const extractRows = await db
    .select({ fileId: stageRuns.fileId, result: stageRuns.result })
    .from(stageRuns)
    .where(
      and(
        eq(stageRuns.noteSetId, noteSetId),
        eq(stageRuns.stage, "extract"),
        eq(stageRuns.status, "done"),
        inArray(stageRuns.fileId, candidates.map((c) => c.id)),
      ),
    )

  const ocrById = new Map<string, string>()
  const rawLinesById = new Map<string, string[]>()
  const edgeLinesById = new Map<string, string[]>()
  const fullTextById = new Map<string, string>()
  const soft = new Set<string>()
  const hashById = new Map<string, string>()
  for (const r of extractRows) {
    if (!r.fileId || !r.result) continue
    const result = r.result as {
      ocrText?: string
      rawLines?: Array<{ text?: string; centerY?: number }>
      pageHeight?: number
      imageHash?: string; softStaffLines?: boolean
    }
    if (result.softStaffLines) soft.add(r.fileId)
    if (result.ocrText) ocrById.set(r.fileId, result.ocrText)
    const rawLines = (result.rawLines ?? []).map((l) => l.text ?? "")
    if (rawLines.length > 0) rawLinesById.set(r.fileId, rawLines)
    if (rawLines.length > 0) {
      const lines = (result.rawLines ?? []).map((l) => ({ text: l.text ?? "", centerY: l.centerY }))
      edgeLinesById.set(r.fileId, edgeLines(lines, result.pageHeight))
    }
    const fullText = rawLines.join("\n")
    if (fullText) fullTextById.set(r.fileId, fullText)
    if (result.imageHash) hashById.set(r.fileId, result.imageHash)
  }

  const stageInputs: VoiceDedupeFileInput[] = candidates.map((c) => {
    const imageHash = hashById.get(c.id)
    const fullText = fullTextById.get(c.id)
    const rawLines = rawLinesById.get(c.id)
    const edges = edgeLinesById.get(c.id)
    return {
      fileId: c.id,
      slot: c.slot,
      ocrText: ocrById.get(c.id) ?? "",
      scanCut: c.scanCut,
      placedByHand: c.placedByHand,
      softStaffLines: soft.has(c.id),
      ...(c.pencil !== undefined ? { pencil: c.pencil } : {}),
      ...(c.approvedAtMs !== undefined ? { approvedAtMs: c.approvedAtMs } : {}),
      sortOrder: c.sortOrder,
      createdAtMs: c.createdAtMs,
      ...(imageHash ? { imageHash } : {}),
      ...(fullText ? { fullText } : {}),
      // The numbered titles and part lines are read from these: another song
      // of a song book or another part is never a second scan.
      ...(rawLines ? { rawLines } : {}),
      ...(edges ? { edgeLines: edges } : {}),
      ...(c.pageIndex !== undefined ? { pageIndex: c.pageIndex } : {}),
      ...(c.firstPage ? { firstPage: true } : {}),
      ...(c.clef !== undefined ? { clef: c.clef } : {}),
    }
  })

  const { duplicates: stageDuplicates } = executeVoiceDedupeStage(
    { files: stageInputs },
    // Band arrangements rarely print more than two pages for a single voice.
    // Anything past the second scan in a slot is treated as a duplicate we
    // couldn't otherwise detect via OCR text.
    { maxPagesPerSlot: 2 },
  )

  // A page a person marked "Trenger ny skann": the stage ranks by approval,
  // scanner cut and position, and knows nothing of the mark. A new scan of a
  // bad page is often too far from it for the dedupe stage (5 dHash bits), so
  // this is where the two are paired, and the same time rule decides which
  // one the set uses (lib/later-scan.ts, as in run-dedupe.ts): only a scan
  // made after the mark takes the page's place.
  //
  // The rule reads each page as a star around the copy in use, so a page the
  // stage demoted in the same pass is followed to its root first.
  const demotedTo = new Map(stageDuplicates.map((d) => [d.fileId, d.duplicateOfId]))
  const stars = stageDuplicates.map((d) => ({
    ...d,
    duplicateOfId: duplicateRoot(d.fileId, (id) => demotedTo.get(id)),
  }))
  const copies = new Map<string, PageCopy>(
    rows.map((r) => [
      r.id,
      // No page a member ignored gets this far (see the query above).
      { fileId: r.id, createdAtMs: r.createdAt.getTime(), markedAtMs: markedAtMs(r), ignoredByHand: false },
    ]),
  )
  const { duplicates, decided } = settleMarkedPages(stars, (id) => copies.get(id))

  await writeVoiceDuplicates(noteSetId, duplicates)

  // The marked page hands its place to the scan that replaces it, as it does
  // when the dedupe stage pairs the two. A marked page that stays in use
  // takes nothing from its older copies.
  for (const [inUse, replaces] of decided) {
    pipelineLog(
      "dedupe",
      noteSetId,
      replaces
        ? `voice-dedupe: ${inUse.slice(0, 8)} replaces ${replaces.slice(0, 8)}, which a person marked (new scan wanted, or off its voice)`
        : `voice-dedupe: ${inUse.slice(0, 8)} has a person's mark (new scan wanted, or off its voice) and stays in use: no newer scan`,
    )
    if (replaces) await handOverPlace(replaces, inUse)
  }
  return duplicates.length
}

/**
 * Store what voice dedupe found. The page may already have duplicates of its
 * own from the dedupe stage, so they move along: every version of a page points
 * straight at the version the set uses.
 */
export async function writeVoiceDuplicates(
  noteSetId: string,
  duplicates: ReadonlyArray<VoiceDedupePair>,
): Promise<void> {
  const demotedTo = new Map(duplicates.map((d) => [d.fileId, d.duplicateOfId]))
  for (const dup of duplicates) {
    const target = duplicateRoot(dup.fileId, (id) => demotedTo.get(id))
    // Mark as duplicate. The analyze stage that ran just before already
    // wrote assigned_instrument and page_category to this file — now that
    // we know it's a duplicate of `dup.duplicateOfId`, its own assignment
    // is redundant (the primary represents the voice). Leaving it set
    // means a UI query that doesn't filter by duplicate_of_id sees the
    // same voice attributed to two files.
    await db
      .update(files)
      // An older version is never the approved one (lib/page-verdict.ts).
      .set({ duplicateOfId: target, pageApprovedAt: null, pageApprovedBy: null, updatedAt: new Date() })
      .where(or(eq(files.id, dup.fileId), eq(files.duplicateOfId, dup.fileId)))

    // Clear analyze-stage data per-field, respecting manual overrides on
    // each field independently (a manual page_category shouldn't block
    // clearing an auto-set instrument and vice versa).
    await db
      .update(files)
      .set({ pageCategory: null, pageCategorySource: null, updatedAt: new Date() })
      .where(
        and(
          eq(files.id, dup.fileId),
          sql`(${files.pageCategorySource} IS NULL OR ${files.pageCategorySource} = 'auto')`,
        ),
      )
    await db
      .update(files)
      .set({ assignedInstrument: null, assignedInstrumentSource: null, updatedAt: new Date() })
      .where(
        and(
          eq(files.id, dup.fileId),
          sql`(${files.assignedInstrumentSource} IS NULL OR ${files.assignedInstrumentSource} = 'auto')`,
        ),
      )

    pipelineLog(
      "dedupe",
      noteSetId,
      `voice-dedupe ${dup.fileId.slice(0, 8)} → ${target.slice(0, 8)} (slot ${dup.slot}, sim ${dup.textSimilarity.toFixed(2)})`,
    )
  }
}

/**
 * Augment `expected_instruments` with voices the parser actually found in
 * scans but the overview either didn't list or listed with a different
 * key/clef.
 *
 * Runs after `runVoiceDedupe` so the `files.assigned_instrument` column
 * reflects the final, deduped state. Pure rewrite of the column based on
 * (a) the existing overview-derived entries on the note set and (b) the
 * current assigned instruments on non-duplicate files — re-running it is
 * idempotent.
 *
 * Tagging (Option C):
 *   - `overview`         — kept as-is from the overview pass
 *   - `overview-variant` — same name+voice as an overview entry, different
 *                          key or clef. Doesn't itself count as "missing";
 *                          a sibling variant satisfies its overview slot.
 *   - `scan-only`        — name not present in the overview at all.
 */
async function augmentExpectedWithScans(noteSetId: string, orgId: string): Promise<void> {
  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { expectedInstruments: true },
  })
  if (!noteSet) return

  const previous = (noteSet.expectedInstruments as ExpectedInstrument[] | null) ?? []

  // Pull final assigned instruments from non-duplicate, non-ignored files.
  const rows = await db
    .select({ assignedInstrument: files.assignedInstrument })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
      ),
    )

  const scans: ScanInstrument[] = []
  for (const r of rows) {
    const inst = r.assignedInstrument as {
      name?: string
      key?: string
      voice?: number
      clef?: Clef
      group?: string
      label?: string
      part?: string
    } | null
    if (!inst?.name) continue
    scans.push({
      name: inst.name,
      key: inst.key ?? "",
      voice: inst.voice ?? 1,
      ...(inst.clef ? { clef: inst.clef as Clef } : {}),
      ...(inst.part ? { part: inst.part } : {}),
      group: inst.group ?? "",
      ...(inst.label ? { label: inst.label } : {}),
    })
  }

  const next = computeExpectedWithVariants(previous, scans)

  await db
    .update(noteSets)
    .set({
      expectedInstruments: next.length > 0 ? next : null,
      updatedAt: new Date(),
    })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  const variants = next.filter((e) => e.source === "overview-variant").length
  const scanOnly = next.filter((e) => e.source === "scan-only").length
  if (variants + scanOnly > 0) {
    pipelineLog("analyze", noteSetId, "expected augmented with scans", {
      variants,
      scanOnly,
    })
  }
}

export async function runAnalyze(
  noteSetId: string,
  signal: AbortSignal,
  orgId: string,
): Promise<void> {
  // Analysis re-extracts pages (vision) and asks a model for the title and
  // credits: both only for an org that has opted in to AI.
  return withOrgFeature(orgId, "ai", () => runAnalyzeScoped(noteSetId, signal, orgId))
}

async function runAnalyzeScoped(
  noteSetId: string,
  signal: AbortSignal,
  orgId: string,
): Promise<void> {
  const analyzeRun = await db.query.stageRuns.findFirst({
    where: and(
      eq(stageRuns.noteSetId, noteSetId),
      eq(stageRuns.stage, "analyze"),
      isNull(stageRuns.fileId),
    ),
  })

  if (!analyzeRun || analyzeRun.status !== "pending") return

  await db
    .update(stageRuns)
    .set({ status: "processing", updatedAt: new Date() })
    .where(eq(stageRuns.id, analyzeRun.id))

  try {
    await checkAborted(signal, noteSetId)

    // Get all done files
    const fileRows = await db
      .select({
        id: files.id,
        duplicateOfId: files.duplicateOfId,
        ignoredAt: files.ignoredAt,
        cleanAnalysis: files.cleanAnalysis,
        originalName: files.originalName,
        sourceId: files.sourceId,
        sourcePageNumber: files.sourcePageNumber,
        assignedInstrument: files.assignedInstrument,
        assignedInstrumentSource: files.assignedInstrumentSource,
      })
      .from(files)
      .where(and(eq(files.noteSetId, noteSetId), eq(files.status, "done")))

    // Get extract stage_run results for OCR text
    const extractRuns = await db
      .select({
        fileId: stageRuns.fileId,
        result: stageRuns.result,
      })
      .from(stageRuns)
      .where(
        and(
          eq(stageRuns.noteSetId, noteSetId),
          eq(stageRuns.stage, "extract"),
          eq(stageRuns.status, "done"),
          sql`${stageRuns.fileId} IS NOT NULL`,
        ),
      )

    const extractMap = new Map<string, { ocrText: string; lines: OcrLine[]; rawLines?: OcrLine[]; pageHeight: number; imageHash?: string; ocrUpscaled?: boolean; detectedClef?: Clef; turnedLines?: TurnedLine[] }>()
    for (const run of extractRuns) {
      if (run.fileId && run.result) {
        const r = run.result as { ocrText?: string; lines?: OcrLine[]; rawLines?: OcrLine[]; pageHeight?: number; imageHash?: string; ocrUpscaled?: boolean; detectedClef?: Clef; turnedLines?: TurnedLine[] }
        extractMap.set(run.fileId, {
          ocrText: r.ocrText ?? "",
          lines: r.lines ?? [],
          rawLines: r.rawLines,
          pageHeight: r.pageHeight ?? 0,
          imageHash: r.imageHash,
          ocrUpscaled: r.ocrUpscaled,
          detectedClef: r.detectedClef,
          turnedLines: r.turnedLines,
        })
      }
    }

    // Re-extract files that are missing rawLines or were extracted before the
    // dual-resolution OCR pass was added. Without the upscaled pass, dense
    // pages like conductor scores lose small instrument labels.
    const needsReextract = [...extractMap.entries()].filter(([, e]) => !e.rawLines || !e.ocrUpscaled)
    if (needsReextract.length > 0) {
      pipelineLog("analyze", noteSetId, "re-extracting files for dual-resolution OCR", { count: needsReextract.length })
      const noteSet = await db.query.noteSets.findFirst({
        where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
        columns: { storageMode: true },
      })
      const storage = getStorage(noteSet?.storageMode ?? "remote")

      for (const [fileId] of needsReextract) {
        await checkAborted(signal, noteSetId)
        try {
          const cleanedBuffer = await storage.read(fileId, "cleaned")
          const fileRow = fileRows.find((f) => f.id === fileId)
          const cleanAnalysis = fileRow?.cleanAnalysis as { imageType?: ImageType } | null
          const fresh = await executeExtractStage({
            cleanedBuffer,
            imageType: cleanAnalysis?.imageType,
          })

          // Update stored extract result with rawLines
          const extractRun = extractRuns.find((r) => r.fileId === fileId)
          if (extractRun) {
            await db
              .update(stageRuns)
              .set({
                result: storedExtract(fresh),
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(stageRuns.fileId, fileId),
                  eq(stageRuns.stage, "extract"),
                  eq(stageRuns.noteSetId, noteSetId),
                ),
              )
          }

          extractMap.set(fileId, {
            ocrText: fresh.ocrText,
            lines: fresh.lines,
            rawLines: fresh.rawLines,
            pageHeight: fresh.pageHeight,
            imageHash: fresh.imageHash,
            ocrUpscaled: fresh.ocrUpscaled,
            detectedClef: fresh.detectedClef,
            turnedLines: fresh.turnedLines,
          })
        } catch (err) {
          pipelineLog("analyze", noteSetId, `re-extract failed for ${fileId}`, { error: err instanceof Error ? err.message : "unknown" })
        }
      }
    }

    const analyzeInputs: AnalyzeFileInput[] = []
    for (const f of fileRows) {
      if (f.ignoredAt) continue
      const extract = extractMap.get(f.id)
      if (!extract) continue
      const cleanAnalysis = f.cleanAnalysis as { imageType?: ImageType } | null
      const placedOn =
        f.assignedInstrumentSource === "manual" ? (f.assignedInstrument as StoredInstrument | null) : null
      analyzeInputs.push({
        fileId: f.id,
        ocrText: extract.ocrText,
        lines: extract.lines,
        rawLines: extract.rawLines,
        pageHeight: extract.pageHeight,
        isDuplicate: f.duplicateOfId !== null,
        imageHash: extract.imageHash,
        imageType: cleanAnalysis?.imageType,
        detectedClef: extract.detectedClef,
        turnedLines: extract.turnedLines,
        ...(f.sourceId && f.sourcePageNumber !== null && !SPLIT_PAGE_NAME.test(f.originalName)
          ? { sheet: { sourceId: f.sourceId, pageNumber: f.sourcePageNumber } }
          : {}),
        ...(placedOn?.name
          ? { placedOn: { ...placedOn, name: placedOn.name, key: placedOn.key ?? "", voice: placedOn.voice ?? 1 } }
          : {}),
      })
    }

    await checkAborted(signal, noteSetId)

    pipelineLog("analyze", noteSetId, "executing analyze", { fileCount: analyzeInputs.length })
    const output = await pipelineTimed("analyze", noteSetId, "executeAnalyzeStage", () =>
      executeAnalyzeStage({ files: analyzeInputs, context: { noteSetId } }),
    )

    await checkAborted(signal, noteSetId)

    if (output.llmError) {
      log.warn("analyze LLM metadata failed, title and credits from heuristic", {
        noteSetId,
        error: output.llmError,
      })
    }

    await db
      .update(stageRuns)
      .set({ status: "done", result: { ...output }, updatedAt: new Date() })
      .where(eq(stageRuns.id, analyzeRun.id))

    // Persist page categories and instrument assignments to files table
    const duplicateFileIds = new Set(
      fileRows.filter((f) => f.duplicateOfId !== null).map((f) => f.id),
    )
    await persistAnalyzeResults(noteSetId, output, duplicateFileIds, orgId)

    // Cross-file key consensus: page-2 OCR sometimes drops the key designator
    // from a publisher's running header; inherit it from the page-1 scan so
    // the voice doesn't split into two rows.
    const keyFixCount = await pipelineTimed(
      "analyze",
      noteSetId,
      "applyKeyConsensus",
      () => applyKeyConsensus(noteSetId),
    )
    if (keyFixCount > 0) {
      pipelineLog("analyze", noteSetId, "key consensus filled missing keys", {
        count: keyFixCount,
      })
    }

    await pipelineTimed("analyze", noteSetId, "applyFlexPageParts", () => applyFlexPageParts(noteSetId, orgId, output))

    // Does the set hold more than one piece? Stored for the set's page to
    // offer a split; while the suggestion stands, voice-dedupe runs per
    // piece so the second piece's parts are not hidden as duplicates.
    const clusters = await pipelineTimed(
      "analyze",
      noteSetId,
      "detectPieceSplit",
      () => detectPieceSplit(noteSetId, orgId, output, extractMap),
    )

    // Within-voice dedupe: catch scan-twins that escaped the global dedupe
    // because of OCR wobble (different key readings, stray trailing garbage).
    const voiceDupeCount = await pipelineTimed(
      "analyze",
      noteSetId,
      "runVoiceDedupe",
      () => runVoiceDedupe(noteSetId, clusters),
    )
    pipelineLog("analyze", noteSetId, "voice-dedupe complete", { newDuplicates: voiceDupeCount })
    // Both passes that pair scans are done: what is in use now stays in use.
    await forgetHandOvers(noteSetId)

    // Expand expected_instruments with scan-found variants and scan-only
    // voices, now that the assigned-instrument column has settled.
    await pipelineTimed(
      "analyze",
      noteSetId,
      "augmentExpectedWithScans",
      () => augmentExpectedWithScans(noteSetId, orgId),
    )

    // Title and credits, except the ones a member typed
    await saveAnalyzedMetadata(noteSetId, orgId, output, filenameTitle(fileRows))

    // Advance store stage_run to pending
    const storeRun = await db.query.stageRuns.findFirst({
      where: and(
        eq(stageRuns.noteSetId, noteSetId),
        eq(stageRuns.stage, "store"),
        isNull(stageRuns.fileId),
      ),
    })
    if (storeRun) {
      await db
        .update(stageRuns)
        .set({ status: "pending", updatedAt: new Date() })
        .where(eq(stageRuns.id, storeRun.id))
    }

    await db
      .update(noteSets)
      .set({ pipelineStatus: "storing", updatedAt: new Date() })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

    // Finalize store (currently no-op) and set pipeline to done
    if (storeRun) {
      await db
        .update(stageRuns)
        .set({ status: "done", result: { stored: true }, updatedAt: new Date() })
        .where(eq(stageRuns.id, storeRun.id))
    }
    // The voices as this run left them, for the list pages' status
    // (lib/note-set-status.ts). Written before `done` so nobody reads a
    // finished set with a stale summary.
    await pipelineTimed("store", noteSetId, "refreshVoiceSummary", () =>
      refreshVoiceSummary(noteSetId),
    )
    await db
      .update(noteSets)
      .set({ pipelineStatus: "done", updatedAt: new Date() })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

    pipelineLog("pipeline", noteSetId, "pipeline complete")
  } catch (error) {
    if (signal.aborted) {
      await db
        .update(stageRuns)
        .set({ status: "failed", error: "Aborted", updatedAt: new Date() })
        .where(eq(stageRuns.id, analyzeRun.id))
      await db
        .update(noteSets)
        .set({ pipelineStatus: "failed", updatedAt: new Date() })
        .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
      return
    }
    const message = error instanceof Error ? error.message : "Unknown error"
    await db
      .update(stageRuns)
      .set({ status: "failed", error: message, updatedAt: new Date() })
      .where(eq(stageRuns.id, analyzeRun.id))
    await db
      .update(noteSets)
      .set({ pipelineStatus: "failed", updatedAt: new Date() })
      .where(eq(noteSets.id, noteSetId))
  }
}
