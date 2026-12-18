import { db } from "@/db/index"
import { files, stageRuns, noteSets } from "@/db/schema"
import { and, eq, isNull, or, sql } from "drizzle-orm"
import { executeDedupeStage } from "@notegruva/core/pipeline/stages/dedupe-stage"
import { runAnalyze } from "@/lib/run-analyze"
import { detectAndMarkIgnoredPages } from "@/lib/detect-ignored"
import { pipelineLog, pipelineTimed, checkAborted } from "@/lib/pipeline-log"
import { buildDedupeInputs, preferCleanStageCopies, preferWholeStageCopies, type DedupeExtract, type DedupePage } from "@/lib/dedupe-inputs"
import { handOverPlace } from "@/lib/hand-over"
import { markedAtMs, settleMarkedPages, type PageCopy } from "@/lib/later-scan"
import { placedByHand } from "@/lib/voice-unassigned"

export async function runDedupe(
  noteSetId: string,
  signal: AbortSignal,
  orgId: string,
): Promise<void> {
  const dedupeRun = await db.query.stageRuns.findFirst({
    where: and(
      eq(stageRuns.noteSetId, noteSetId),
      eq(stageRuns.stage, "dedupe"),
      isNull(stageRuns.fileId),
    ),
  })

  if (!dedupeRun || dedupeRun.status !== "pending") return

  await db
    .update(stageRuns)
    .set({ status: "processing", updatedAt: new Date() })
    .where(eq(stageRuns.id, dedupeRun.id))

  try {
    await checkAborted(signal, noteSetId)

    // Get all files that finished processing
    const fileRows = await db
      .select({
        id: files.id,
        sortOrder: files.sortOrder,
        duplicateOfId: files.duplicateOfId,
        rescanRequestedAt: files.rescanRequestedAt,
        ignoredAt: files.ignoredAt,
        ignoredSource: files.ignoredSource,
        scanCut: files.scanCut,
        pencilMarks: files.pencilMarks,
        pageApprovedAt: files.pageApprovedAt,
        pageCategory: files.pageCategory,
        pageCategorySource: files.pageCategorySource,
        assignedInstrumentSource: files.assignedInstrumentSource,
        voiceUnassignedAt: files.voiceUnassignedAt,
        createdAt: files.createdAt,
      })
      .from(files)
      .where(and(eq(files.noteSetId, noteSetId), eq(files.status, "done")))

    // Get extract stage_run results for OCR text + pre-computed image hashes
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

    const extractMap = new Map<string, DedupeExtract>()
    for (const run of extractRuns) {
      if (run.fileId && run.result) extractMap.set(run.fileId, run.result as DedupeExtract)
    }

    await checkAborted(signal, noteSetId)

    // Auto-detect and mark ignored (blank/empty) pages before deduping
    const ignoredIds = await detectAndMarkIgnoredPages(noteSetId)
    pipelineLog("dedupe", noteSetId, "ignored pages detected", { count: ignoredIds.size })

    await checkAborted(signal, noteSetId)

    // Which pages enter the stage, best copy first (lib/dedupe-inputs.ts). No
    // image fetch is needed: the image hash was computed at extract, from the
    // lossless cleaned PNG.
    const ignoredByHand = new Set(
      fileRows.filter((f) => f.ignoredAt != null && f.ignoredSource === "manual").map((f) => f.id),
    )
    const cut = new Set(fileRows.filter((f) => f.scanCut != null).map((f) => f.id))
    const placed = new Set(fileRows.filter(placedByHand).map((f) => f.id))
    const pageRows: DedupePage[] = fileRows
      .filter((f) => !ignoredIds.has(f.id))
      .map((f) => ({
        id: f.id,
        duplicateOfId: f.duplicateOfId,
        ignoredByHand: ignoredByHand.has(f.id),
        approvedAtMs: f.pageApprovedAt?.getTime() ?? null,
        cut: cut.has(f.id),
        pencil: f.pencilMarks,
        placedByHand: placed.has(f.id),
        sortOrder: f.sortOrder,
        ...(f.pageCategorySource === "manual" ? { categoryByHand: f.pageCategory } : {}),
      }))
    const dedupeInputs = buildDedupeInputs(pageRows, (id) => extractMap.get(id))

    await checkAborted(signal, noteSetId)

    pipelineLog("dedupe", noteSetId, "executing dedupe", { fileCount: dedupeInputs.length })
    for (const f of dedupeInputs) {
      pipelineLog("dedupe", noteSetId, `input ${f.fileId.slice(0, 8)} ocrText`, { length: f.ocrText.length, text: f.ocrText.slice(0, 200) })
    }
    const { duplicates: stageDuplicates, comparisons, boilerplateLines } = await pipelineTimed(
      "dedupe",
      noteSetId,
      "executeDedupeStage",
      () => executeDedupeStage({ files: dedupeInputs }),
    )

    // A page a person marked, "Trenger ny skann" (lib/rescan.ts) or off its
    // voice (lib/voice-unassigned.ts): only a scan made after that moment
    // takes its place, and the marked page becomes its duplicate. So a rescan
    // settles itself, with no "prefer this" in the lightbox (docs/use-cases.md,
    // *Rescans*). A copy that was already there stays the page's older
    // version: the mark is on the page, not on one scan of it, and a re-run
    // with no new scan must change nothing. The sort above cannot tell the
    // two apart (the duplicate links were cleared before this run), so the
    // pick is made per page here, by time (lib/later-scan.ts).
    const copies = new Map<string, PageCopy>(
      fileRows.map((f) => [
        f.id,
        {
          fileId: f.id,
          createdAtMs: f.createdAt.getTime(),
          markedAtMs: markedAtMs(f),
          ignoredByHand: ignoredByHand.has(f.id),
        },
      ]),
    )
    const settled = settleMarkedPages(stageDuplicates, (id) => copies.get(id))
    const { decided } = settled

    // Of the copies of one page, the least clipped one is in use: a photocopy
    // cut before scanning has no scan_cut, but its text lacks letters
    // (clipped-copy.ts in core). Only a copy that ranks the same on every
    // earlier key may take the place, and a page a person marked is settled
    // by time above and left alone.
    const { duplicates: whole, replaced: unclipped } = preferWholeStageCopies(
      settled.duplicates,
      pageRows,
      dedupeInputs,
      (id) => extractMap.get(id),
      (inUse) => decided.has(inUse),
    )
    for (const [inUse, clipped] of unclipped) {
      pipelineLog("dedupe", noteSetId, `${inUse.slice(0, 8)} replaces ${clipped.slice(0, 8)}, whose text is clipped`)
    }
    // Then the clean one: a copy written on in pencil loses to one that is
    // not (pencil-copy.ts in core), unless that one is clipped against it.
    const { duplicates, replaced: cleaner } = preferCleanStageCopies(
      whole,
      pageRows,
      dedupeInputs,
      (id) => extractMap.get(id),
      (inUse) => decided.has(inUse),
    )
    for (const [inUse, marked] of cleaner) {
      pipelineLog("dedupe", noteSetId, `${inUse.slice(0, 8)} replaces ${marked.slice(0, 8)}, which has pencil marks`)
    }
    for (const [inUse, replaces] of decided) {
      pipelineLog(
        "dedupe",
        noteSetId,
        replaces
          ? `${inUse.slice(0, 8)} replaces ${replaces.slice(0, 8)}, which a person marked (new scan wanted, or off its voice)`
          : `${inUse.slice(0, 8)} has a person's mark (new scan wanted, or off its voice) and stays in use: no newer scan`,
      )
    }
    pipelineLog("dedupe", noteSetId, "boilerplate detected", { count: boilerplateLines.length, lines: boilerplateLines })
    for (const c of comparisons ?? []) {
      pipelineLog("dedupe", noteSetId, `compare ${c.fileA.slice(0, 8)}↔${c.fileB.slice(0, 8)}: ${c.result}`, {
        imageDistance: c.imageDistance,
        textSimilarity: c.textSimilarity,
        rawTextSimilarity: c.rawTextSimilarity,
        textThreshold: c.textThreshold,
        strippedAvailable: c.strippedAvailable,
        ...(c.scoreMatch !== undefined ? { scoreMatch: c.scoreMatch } : {}),
      })
    }

    await checkAborted(signal, noteSetId)

    // Update duplicateOfId for each duplicate pair. Versions the page kept
    // from before this run (see above) move along, so every version points
    // straight at the one in use.
    for (const dup of duplicates) {
      await db
        .update(files)
        // An older version is never the approved one (lib/page-verdict.ts):
        // the scan that takes its place has not been looked at.
        .set({
          duplicateOfId: dup.duplicateOfId,
          pageApprovedAt: null,
          pageApprovedBy: null,
          updatedAt: new Date(),
        })
        .where(or(eq(files.id, dup.fileId), eq(files.duplicateOfId, dup.fileId)))
    }

    // A marked page that lost to its new scan hands over its place: the new
    // scan takes its position and any voice a person set by hand, as
    // "Foretrekk denne" would (handOverPlace in lib/hand-over.ts).
    // Only the marked page hands over, and only to the scan that replaces it.
    // A marked page that stays in use takes nothing from its older copies:
    // it keeps its place, and a voice one of them once had does not come back.
    //
    // On a page with no mark, a cut, clipped or written-on page that lost to a whole copy hands over
    // the same way, so a voice someone put it on stays on the page the
    // set shows. So does a copy a person placed that lost to one nobody
    // placed (it read no label and the other did): what the person set
    // stays on the page the set shows, whatever the new copy reads.
    const handsOver = (loser: string, winner: string) =>
      decided.has(winner)
        ? decided.get(winner) === loser
        : unclipped.get(winner) === loser ||
          cleaner.get(winner) === loser ||
          (cut.has(loser) && !cut.has(winner)) ||
          (placed.has(loser) && !placed.has(winner))
    for (const dup of duplicates) {
      if (!handsOver(dup.fileId, dup.duplicateOfId)) continue
      await handOverPlace(dup.fileId, dup.duplicateOfId)
    }

    // The memory of a hand-over ends for a page the run leaves in use. Not
    // here: voice dedupe pairs scans too (forgetHandOvers, run-analyze.ts).

    // Mark dedupe done
    await db
      .update(stageRuns)
      .set({ status: "done", result: { duplicates, boilerplateLines }, updatedAt: new Date() })
      .where(eq(stageRuns.id, dedupeRun.id))

    // Advance analyze stage_run to pending
    const analyzeRun = await db.query.stageRuns.findFirst({
      where: and(
        eq(stageRuns.noteSetId, noteSetId),
        eq(stageRuns.stage, "analyze"),
        isNull(stageRuns.fileId),
      ),
    })
    if (analyzeRun) {
      await db
        .update(stageRuns)
        .set({ status: "pending", updatedAt: new Date() })
        .where(eq(stageRuns.id, analyzeRun.id))
    }

    await db
      .update(noteSets)
      .set({ pipelineStatus: "analyzing", updatedAt: new Date() })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

    // Continue the chain — analyze checks the signal too
    await runAnalyze(noteSetId, signal, orgId)
  } catch (error) {
    if (signal.aborted) {
      await db
        .update(stageRuns)
        .set({ status: "failed", error: "Aborted", updatedAt: new Date() })
        .where(eq(stageRuns.id, dedupeRun.id))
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
      .where(eq(stageRuns.id, dedupeRun.id))
    await db
      .update(noteSets)
      .set({ pipelineStatus: "failed", updatedAt: new Date() })
      .where(eq(noteSets.id, noteSetId))
  }
}
