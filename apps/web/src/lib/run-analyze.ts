import { db } from "@/db/index"
import { saveAnalyzedMetadata } from "@/lib/typed-metadata"
import { stageRuns, noteSets } from "@/db/schema"
import { and, eq, isNull, inArray, sql } from "drizzle-orm"
import { filenameTitle } from "@/lib/set-title"
import { executeAnalyzeStage } from "@notegruva/core/pipeline/stages/analyze-stage"
import { executeExtractStage } from "@notegruva/core/pipeline/stages/extract-stage"
import { detectEditions, edgeLines, type AnalyzeFileInput, type AnalyzeStageOutput } from "@notegruva/core/pipeline"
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
import { EDITIONS } from "@/lib/editions"
import type { SplitSuggestion } from "@/lib/split-suggestion"
import { pipelineLog, pipelineTimed, checkAborted, failRun, setRunStatus } from "@/lib/pipeline-log"
import { commitDraft } from "@/lib/commit-draft"
import {
  clearVoice,
  donePages,
  linkVersion,
  pagesInUse,
  type DraftPage,
  type SetDraft,
} from "@/lib/set-draft"
import type { RunOutcome } from "@/lib/run-dedupe"
import { logger } from "@/lib/log"
import { withOrgFeature } from "@/lib/org-features"
import { getStorage } from "@/lib/storage"
import { storedExtract } from "@/lib/stored-extract"
import { reconcileKeysWithinVoice } from "@/lib/key-consensus"
import { reconcileClefsWithinVoice } from "@/lib/clef-consensus"
import { voiceSummaryFor } from "@/lib/voice-summary"
import {
  computeExpectedWithVariants,
  keepManualVoices,
  type ExpectedInstrument,
  type ScanInstrument,
} from "@/lib/expected-variants"
import type { Clef, InstrumentGroupKey, PageType, TurnedLine } from "@notegruva/parser"
import { hasVariableClef, sharedPartNames } from "@notegruva/parser"
import { voiceSlot } from "@/lib/voice-slot"
import { missingPageParts, moveMergedIds, moveVoiceIds, voiceIdsWithPart } from "@/lib/flex-parts"
import { parseVoiceNameId, readMergedVoices, readVoiceNames, voiceNameId } from "@/lib/voice-names"
import { isFirstPage } from "@/lib/page-order"
import { categoryRulesOutVoice, placedByHand } from "@/lib/voice-unassigned"

const log = logger("pipeline")

/** How `preparePageAndStore` names the parts cut from one page. */
const SPLIT_PAGE_NAME = / \(del \d+\)$/

/** The page of the uploaded file this page is. Null for a photo, and for a part
 *  cut from a page. */
function sheetOf(page: DraftPage): { sourceId: string; pageNumber: number } | null {
  if (!page.sourceId || page.sourcePageNumber === null || SPLIT_PAGE_NAME.test(page.originalName)) return null
  return { sourceId: page.sourceId, pageNumber: page.sourcePageNumber }
}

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

/** What the analysis found for the set itself, for the write at the end. */
interface SetFindings {
  output: AnalyzeStageOutput
  /** Voices of a flex set that got their part number: old voice id to new. */
  voicesWithPart: Map<string, string>
  split: SplitSuggestion | null
}

/**
 * Put what the analysis read off each page on the draft. What a person set
 * (source "manual") is left alone, and older versions are skipped. A category
 * a person set also decides whether the page may have a voice: a cover, an
 * overview, or a page taken off its voice gets none (lib/voice-unassigned.ts).
 */
function applyAnalyzeResults(draft: SetDraft, output: AnalyzeStageOutput): void {
  for (const read of output.pages) {
    const page = draft.pages.get(read.fileId)
    if (!page || page.duplicateOfId !== null) continue
    const category = toPageCategory(read.pageType)

    // The page's text may still name a voice, but a person said the page is
    // something else. Storing the voice anyway kept the page out of its voice
    // row (that needs the "instrument" category) while key consensus, voice
    // dedupe and the expected list still counted it: a newer scan of the page
    // was hidden as its duplicate and the voice showed as missing.
    const noVoice = categoryRulesOutVoice(page)
    if (page.pageCategorySource !== "manual") {
      page.pageCategory = category
      page.pageCategorySource = category ? "auto" : null
    }
    page.cleanAnalysis = withPageFacts(page.cleanAnalysis, read)

    if (page.assignedInstrumentSource === "manual") continue
    const instrument =
      read.pageType === "instrument" && read.instrument && !noVoice
        ? {
            name: read.instrument,
            key: read.key,
            voice: read.voice,
            group: read.group,
            ...(read.label ? { label: read.label } : {}),
            ...(read.clef ? { clef: read.clef } : {}),
            ...(read.part ? { part: read.part } : {}),
            ...(read.pageIndex !== undefined ? { pageIndex: read.pageIndex } : {}),
          }
        : null
    page.assignedInstrument = instrument
    page.assignedInstrumentSource = instrument ? "auto" : null
  }
}

/**
 * What the page says about its place in its part (lib/page-order.ts). It
 * belongs to the page, not to its voice, so it is kept also when a person set
 * the voice, and replaced on every run. The mark of an order a person dragged
 * the pages into stays (`mergeDraft`). The number of parts a flex score or info
 * sheet names goes with it (lib/flex-parts.ts).
 */
function withPageFacts(cleanAnalysis: unknown, read: AnalyzeStageOutput["pages"][number]): unknown {
  if (typeof cleanAnalysis !== "object" || cleanAnalysis === null || Array.isArray(cleanAnalysis)) return cleanAnalysis
  const { flexPartCount: _old, ...rest } = cleanAnalysis as Record<string, unknown>
  return {
    ...rest,
    pageOrder: read.pageOrder ?? {},
    ...(read.partCount ? { flexPartCount: read.partCount } : {}),
  }
}

/**
 * The set's voice list before the scans are held against it: the overview's
 * lines, or without an overview the voices the pages name. Variant and
 * scan-only entries are added by `withScannedVoices`.
 */
function declaredVoices(output: AnalyzeStageOutput): ExpectedInstrument[] {
  if (output.overviewInstruments.length > 0) {
    return output.overviewInstruments.map((inst) => ({
      name: inst.name,
      key: inst.key,
      voice: inst.voice,
      group: inst.group,
      ...(inst.clef ? { clef: inst.clef } : {}),
      raw: inst.raw,
      ...(inst.label ? { label: inst.label } : {}),
      source: "overview",
    }))
  }
  // Tagged `scan-only`, since there is no declared list to validate against:
  // nothing here is a "missing" candidate.
  return output.instruments.map((inst) => ({
    name: inst.name,
    key: inst.key,
    voice: inst.voice,
    group: inst.group,
    raw: "",
    source: "scan-only",
  }))
}

/**
 * Cross-file key and clef consensus within a voice (`clef-consensus.ts` for
 * the clef). Publishers sometimes drop the
 * key designator from page-2 running headers ("1st Alto Saxophone - 2"
 * instead of "1st Eb Alto Saxophone - 2"), so the parser stores an empty
 * key for that page and the two scans split into separate UI rows. Inherit
 * the key from a sibling page in the same voice so the rows merge.
 *
 * Runs after `applyAnalyzeResults` and before `runVoiceDedupe` so that
 * the within-voice dedupe sees the unified slot keys.
 */
function applyKeyConsensus(draft: SetDraft): number {
  const pages = pagesInUse(draft)

  const inputs = []
  for (const page of pages) {
    const inst = page.assignedInstrument as StoredInstrument | null
    if (!inst?.name) continue
    inputs.push({
      fileId: page.id,
      name: inst.name,
      key: inst.key ?? "",
      voice: inst.voice ?? 1,
      ...(inst.clef !== undefined ? { clef: inst.clef as string } : {}),
      isManual: page.assignedInstrumentSource === "manual",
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
    const page = draft.pages.get(fileId)
    if (page?.assignedInstrument) page.assignedInstrument = { ...page.assignedInstrument, ...change }
  }
  return changes.size
}

/**
 * Finish the parts of a flex set (lib/flex-parts.ts): give a page with no part
 * number the part of its voice. Returns the voices that got a new id by it, so
 * that the names and merges a person gave them can follow (`setColumns`). Any
 * other set is left as it is.
 *
 * Runs after `applyKeyConsensus`, since a voice is known by its key too, and
 * before `runVoiceDedupe`, so a later page is compared with its own part.
 */
function applyFlexPageParts(draft: SetDraft, output: AnalyzeStageOutput): Map<string, string> {
  if (!output.isFlex) return new Map()
  const readById = new Map(output.pages.map((p) => [p.fileId, p]))
  const pages = pagesInUse(draft).flatMap((page) => {
    const inst = page.assignedInstrument as StoredInstrument | null
    if (!inst?.name) return []
    const read = page.assignedInstrumentSource === "manual" ? readById.get(page.id) : undefined
    return [{ fileId: page.id, voice: { ...inst, name: inst.name }, ...(read ? { read: { name: read.instrument, part: read.part } } : {}) }]
  })

  const found = missingPageParts(pages)
  for (const [fileId, part] of found) {
    const page = draft.pages.get(fileId)
    if (page?.assignedInstrument) page.assignedInstrument = { ...page.assignedInstrument, part }
  }
  if (found.size > 0) pipelineLog("analyze", draft.noteSetId, "flex parts filled on later pages", { count: found.size })
  return voiceIdsWithPart(pages.map((p) => ({ ...p.voice, part: p.voice.part ?? found.get(p.fileId) })))
}

interface FoundSplit {
  split: SplitSuggestion | null
  /** Page ids that voice dedupe must not mix: one list per piece. */
  clusters: string[][] | null
}

/**
 * Does the set hold two editions of its song (docs/spec/batch-ingestion.md, *Two
 * editions of one song*)? Null when it does not. The numbered edition moves out
 * once the result is stored, when nobody has worked on the set
 * (lib/edition-split.ts).
 *
 * `clusters` stand also when a person merged the editions back: the set then
 * holds both, and a sheet of one is still no copy of a sheet of the other.
 */
function detectEditionSplit(
  draft: SetDraft,
  output: AnalyzeStageOutput,
  extractMap: Map<string, { lines: OcrLine[]; rawLines?: OcrLine[]; pageHeight: number }>,
): FoundSplit | null {
  const editions = detectEditions(
    pagesInUse(draft).filter((p) => p.status === "done").map((page) => {
      const inst = page.assignedInstrument as StoredInstrument | null
      const extract = extractMap.get(page.id)
      const sheet = sheetOf(page)
      return {
        fileId: page.id,
        pageType: page.pageCategory,
        voice: inst?.name ? { instrument: sharedPartNames(inst.name)[0], number: inst.voice ?? 1 } : null,
        ...(inst?.pageIndex !== undefined ? { pageIndex: inst.pageIndex } : {}),
        lines: (extract?.rawLines ?? extract?.lines ?? []).map((l) => ({
          text: l.text,
          y: l.centerY / (extract?.pageHeight || 1),
        })),
        ...(sheet ? { sheet } : {}),
      }
    }),
    { flexIsOut: draft.set.editionSplitOff },
  )
  if (!editions) return null
  const pieces = EDITIONS.filter((edition) => editions[edition].length > 0).map((edition) => ({
    edition,
    fileIds: editions[edition],
    titleGuess: output.title,
    confidence: 1,
  }))
  if (pieces.length < 2) return null
  pipelineLog("analyze", draft.noteSetId, "set holds two editions of its song", {
    pages: Object.fromEntries(pieces.map((p) => [p.edition, p.fileIds.length])),
    dismissed: draft.set.splitDismissed,
  })
  return { split: { pieces, detectedAt: new Date().toISOString() }, clusters: pieces.map((p) => p.fileIds) }
}

/**
 * Does the set look like more than one piece? A PDF or a drop can hold two
 * songs back to back (docs/use-cases.md, UC-6b). The piece-cluster stage
 * reads the pages in source order with what analysis just found on them:
 * the per-page title and arrangers, the voice slot, the OCR text and the
 * dHash. Thin wrapper around `executePieceClusterStage`.
 *
 * The suggestion goes to `note_sets.split_suggestion` every run (null when the
 * set looks like one piece), so the set's page can offer the split. `clusters`
 * are the pieces' page ids when the suggestion stands, that is when the
 * director has not dismissed it, so voice-dedupe can run per piece; null
 * otherwise.
 */
function detectPieceSplit(
  draft: SetDraft,
  output: AnalyzeStageOutput,
  extractMap: Map<string, { ocrText: string; imageHash?: string }>,
): FoundSplit {
  const analyzed = new Map(output.pages.map((p) => [p.fileId, p]))
  const pages: PieceClusterPageInput[] = pagesInUse(draft).filter((p) => p.status === "done").map((r) => {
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
      ...(inst?.group ? { group: inst.group } : {}),
      ...(inst?.pageIndex !== undefined ? { pageIndex: inst.pageIndex } : {}),
      ocrText: extract?.ocrText ?? "",
      ...(extract?.imageHash ? { imageHash: extract.imageHash } : {}),
    }
  })

  const { pieces, boundaries } = executePieceClusterStage({ pages })
  if (pieces.length === 0) return { split: null, clusters: null }

  const dismissed = draft.set.splitDismissed
  pipelineLog("analyze", draft.noteSetId, "set looks like more than one piece", {
    pieces: pieces.map((p) => ({ title: p.titleGuess, pages: p.fileIds.length, confidence: p.confidence })),
    boundaries: boundaries.map((b) => b.evidence),
    dismissed,
  })
  return {
    split: { pieces, detectedAt: new Date().toISOString() },
    clusters: dismissed ? null : pieces.map((p) => p.fileIds),
  }
}

/**
 * Post-analyze dedupe pass within each (name, key, voice) slot. Scans that
 * share a voice already have semantic alignment, so OCR-wobble variants can
 * safely be merged at a much looser threshold than the global dedupe stage
 * allows. Thin wrapper around `executeVoiceDedupeStage`.
 *
 * With `clusters` (the pieces a standing split suggestion found), the slot
 * is scoped to the piece: the second piece's "1st Trumpet" is a voice of
 * its own, not a duplicate of the first piece's, until the director splits
 * the set or dismisses the suggestion.
 */
async function runVoiceDedupe(draft: SetDraft, clusters: string[][] | null): Promise<number> {
  const { noteSetId } = draft
  const clusterOf = new Map<string, number>()
  clusters?.forEach((ids, i) => ids.forEach((id) => clusterOf.set(id, i)))
  const rows = pagesInUse(draft)

  const candidates: Array<{
    id: string
    slot: string
    scanCut: boolean
    placedByHand: boolean
    pencil?: number
    approvedAtMs?: number
    pickedAtMs?: number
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
      ...(r.versionPickedAt ? { pickedAtMs: r.versionPickedAt.getTime() } : {}),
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
      ...(c.pickedAtMs !== undefined ? { pickedAtMs: c.pickedAtMs } : {}),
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
      // No page a member ignored gets this far (`pagesInUse`).
      { fileId: r.id, createdAtMs: r.createdAt.getTime(), markedAtMs: markedAtMs(r), ignoredByHand: false },
    ]),
  )
  const { duplicates, decided } = settleMarkedPages(stars, (id) => copies.get(id))

  linkVoiceDuplicates(draft, duplicates)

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
    if (replaces) handOverPlace(draft, replaces, inUse)
  }
  return duplicates.length
}

/**
 * Link what voice dedupe found. The page may already have duplicates of its
 * own from the dedupe stage, so they move along: every version of a page points
 * straight at the version the set uses.
 */
export function linkVoiceDuplicates(draft: SetDraft, duplicates: ReadonlyArray<VoiceDedupePair>): void {
  const demotedTo = new Map(duplicates.map((d) => [d.fileId, d.duplicateOfId]))
  for (const dup of duplicates) {
    const target = duplicateRoot(dup.fileId, (id) => demotedTo.get(id))
    linkVersion(draft, dup.fileId, target)

    // The analyze stage that ran just before put a voice and a category on
    // this page. Now that it is a duplicate of `target`, they are redundant
    // (the primary represents the voice), and leaving them set means a UI
    // query that doesn't filter by duplicate_of_id sees the same voice on two
    // files. Each value by itself: a category set by hand shouldn't block
    // clearing a voice analysis set, and vice versa.
    const page = draft.pages.get(dup.fileId)
    if (page && page.pageCategorySource !== "manual") {
      page.pageCategory = null
      page.pageCategorySource = null
    }
    if (page && page.assignedInstrumentSource !== "manual") clearVoice(page)

    pipelineLog(
      "dedupe",
      draft.noteSetId,
      `voice-dedupe ${dup.fileId.slice(0, 8)} → ${target.slice(0, 8)} (slot ${dup.slot}, sim ${dup.textSimilarity.toFixed(2)})`,
    )
  }
}

/**
 * The voice list with the voices the parser actually found in scans but the
 * overview either didn't list or listed with a different key/clef. `pages` are
 * the pages as they are stored, so with the final, deduped voices.
 *
 * Tagging (Option C):
 *   - `overview`:         kept as-is from the overview pass
 *   - `overview-variant`: same name+voice as an overview entry, different
 *                         key or clef. Doesn't itself count as "missing";
 *                         a sibling variant satisfies its overview slot.
 *   - `scan-only`:        name not present in the overview at all.
 */
function withScannedVoices(declared: ExpectedInstrument[], pages: readonly DraftPage[]): ExpectedInstrument[] {
  const scans: ScanInstrument[] = []
  for (const page of pages) {
    if (page.duplicateOfId !== null || page.ignoredAt !== null) continue
    const inst = page.assignedInstrument as StoredInstrument | null
    if (!inst?.name) continue
    scans.push({
      name: inst.name,
      key: inst.key ?? "",
      voice: inst.voice ?? 1,
      ...(inst.clef ? { clef: inst.clef } : {}),
      ...(inst.part ? { part: inst.part } : {}),
      group: inst.group ?? "",
      ...(inst.label ? { label: inst.label } : {}),
    })
  }
  return computeExpectedWithVariants(declared, scans)
}

/** The first page with category "cover" (by sortOrder, then createdAt as a
 *  deterministic tie-breaker for the common case where all files share
 *  sortOrder 0). A cover a person picked during the run stays. */
function coverOf(draft: SetDraft, pages: readonly DraftPage[], stored: string | null): string | null {
  const covers = pages
    .filter((p) => p.pageCategory === "cover")
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime())
  const picked = stored !== draft.set.coverFileId
  if (picked && (stored === null || covers.some((p) => p.id === stored))) return stored
  return covers[0]?.id ?? null
}

/**
 * The set's own columns after a run, from the pages as they are stored and the
 * set as it is now: a voice made, renamed or merged by hand during the run is
 * in there (`set`), and is kept.
 */
function setColumns(
  draft: SetDraft,
  { output, voicesWithPart, split }: SetFindings,
  pages: readonly DraftPage[],
  set: typeof noteSets.$inferSelect,
): Partial<typeof noteSets.$inferInsert> {
  // Voices a person made by hand ("Ny stemme") are not in the overview and
  // may have no page, so nothing finds them: carry them over. In a flex set
  // such a voice has its own line in the list, so that gets the part too. The
  // other lines are rebuilt from the pages.
  const stored = Array.isArray(set.expectedInstruments) ? (set.expectedInstruments as ExpectedInstrument[]) : []
  const declared = keepManualVoices(declaredVoices(output), stored).map((e) => {
    const part = e.source === "manual" ? parseVoiceNameId(voicesWithPart.get(voiceNameId(e)) ?? "")?.part : undefined
    return part ? { ...e, part } : e
  })
  const expected = withScannedVoices(declared, pages)
  const variants = expected.filter((e) => e.source === "overview-variant").length
  const scanOnly = expected.filter((e) => e.source === "scan-only").length
  if (variants + scanOnly > 0) {
    pipelineLog("analyze", draft.noteSetId, "expected augmented with scans", { variants, scanOnly })
  }

  const expectedInstruments = expected.length > 0 ? expected : null
  // The names and merges a person gave the voices follow them to their new ids.
  const moved = voicesWithPart.size > 0
  const mergedVoices = moved && set.mergedVoices ? moveMergedIds(readMergedVoices(set.mergedVoices), voicesWithPart) : set.mergedVoices
  return {
    coverFileId: coverOf(draft, pages, set.coverFileId),
    expectedInstruments,
    ...(moved && set.voiceNames ? { voiceNames: moveVoiceIds(readVoiceNames(set.voiceNames), voicesWithPart) } : {}),
    ...(moved && set.mergedVoices ? { mergedVoices } : {}),
    splitSuggestion: split,
    // The voices as this run left them, for the list pages' status
    // (lib/note-set-status.ts).
    voiceSummary: voiceSummaryFor({ expectedInstruments, mergedVoices }, pages),
  }
}

export async function runAnalyze(draft: SetDraft, signal: AbortSignal): Promise<RunOutcome> {
  // Analysis re-extracts pages (vision) and asks a model for the title and
  // credits: both only for an org that has opted in to AI.
  return withOrgFeature(draft.orgId, "ai", () => runAnalyzeScoped(draft, signal))
}

async function runAnalyzeScoped(draft: SetDraft, signal: AbortSignal): Promise<RunOutcome> {
  const { noteSetId, orgId } = draft
  const analyzeRun = await db.query.stageRuns.findFirst({
    where: and(
      eq(stageRuns.noteSetId, noteSetId),
      eq(stageRuns.stage, "analyze"),
      isNull(stageRuns.fileId),
    ),
  })

  if (!analyzeRun || analyzeRun.status !== "pending") return "superseded"
  const run = { noteSetId, orgId, stageRunId: analyzeRun.id }

  await db
    .update(stageRuns)
    .set({ status: "processing", updatedAt: new Date() })
    .where(eq(stageRuns.id, analyzeRun.id))

  try {
    await checkAborted(signal, noteSetId)

    const fileRows = donePages(draft)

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
      const storage = getStorage(draft.set.storageMode)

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
      const sheet = sheetOf(f)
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
        ...(sheet ? { sheet } : {}),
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

    applyAnalyzeResults(draft, output)

    // Cross-file key consensus: page-2 OCR sometimes drops the key designator
    // from a publisher's running header; inherit it from the page-1 scan so
    // the voice doesn't split into two rows.
    const keyFixCount = applyKeyConsensus(draft)
    if (keyFixCount > 0) {
      pipelineLog("analyze", noteSetId, "key consensus filled missing keys", {
        count: keyFixCount,
      })
    }

    const voicesWithPart = applyFlexPageParts(draft, output)

    // Does the set hold two editions, or more than one piece? Stored for the set's page to
    // offer a split; while the suggestion stands, voice-dedupe runs per
    // piece so the second piece's parts are not hidden as duplicates.
    const { split, clusters } =
      detectEditionSplit(draft, output, extractMap) ?? detectPieceSplit(draft, output, extractMap)

    // Within-voice dedupe: catch scan-twins that escaped the global dedupe
    // because of OCR wobble (different key readings, stray trailing garbage).
    const voiceDupeCount = await pipelineTimed(
      "analyze",
      noteSetId,
      "runVoiceDedupe",
      () => runVoiceDedupe(draft, clusters),
    )
    pipelineLog("analyze", noteSetId, "voice-dedupe complete", { newDuplicates: voiceDupeCount })
    // Both passes that pair scans are done: what is in use now stays in use.
    forgetHandOvers(draft)

    await checkAborted(signal, noteSetId)
    if (!(await setRunStatus(run, "storing"))) return "superseded"

    // All of it at once, with what a person did meanwhile. `done` comes with
    // it, so nobody reads a finished set with a stale voice list or summary.
    const outcome = await pipelineTimed("store", noteSetId, "commitDraft", () =>
      commitDraft(draft, analyzeRun.id, async (tx, pages, set) => {
        const now = new Date()
        await tx
          .update(noteSets)
          .set({
            ...setColumns(draft, { output, voicesWithPart, split }, pages, set),
            pipelineStatus: "done",
            analyzedAt: now,
            updatedAt: now,
          })
          .where(eq(noteSets.id, noteSetId))
        // Title and credits, except the ones a member typed
        await saveAnalyzedMetadata(noteSetId, orgId, output, tx, filenameTitle(fileRows))
        await tx
          .update(stageRuns)
          .set({ status: "done", result: { ...output }, updatedAt: now })
          .where(eq(stageRuns.id, analyzeRun.id))
        await tx
          .update(stageRuns)
          .set({ status: "done", result: { stored: true }, updatedAt: now })
          .where(and(eq(stageRuns.noteSetId, noteSetId), eq(stageRuns.stage, "store"), isNull(stageRuns.fileId)))
      }),
    )
    pipelineLog("pipeline", noteSetId, outcome === "written" ? "pipeline complete" : `result not stored: ${outcome}`)
    return outcome
  } catch (error) {
    const message = signal.aborted ? "Aborted" : error instanceof Error ? error.message : "Unknown error"
    return (await failRun(run, message)) ? "failed" : "superseded"
  }
}
