import { db } from "@/db/index"
import { notIgnoredByHand } from "@/lib/detect-ignored"
import { files, stageRuns, noteSets } from "@/db/schema"
import { clearDuplicateLinks } from "@/lib/note-set-ready"
import { abortPipelineRun } from "@/lib/pipeline-log"
import { queuePagesForRerun } from "@/lib/rerun-pages"
import { kickProcessing } from "@/lib/ingest-kick"
import { requireEditableNoteSetOrResponse } from "@/lib/note-set-access"
import { logger } from "@/lib/log"
import { observe, recordManualAction } from "@/lib/manual-actions"
import { eq, and, isNull, isNotNull, inArray, sql } from "drizzle-orm"

const log = logger("reextract")

/**
 * "Kjør på nytt → OCR + Analyse": read the pages again from their raw scans
 * (orient → clean → extract), then run dedupe → analyze → store at the
 * note-set level.
 *
 * Reads the raw blob (not the cleaned one) so any improvements to the
 * orient/clean stages take effect on existing data. With `fileIds` in
 * the body, only those files are reprocessed; the rest of the note set
 * keeps its existing cleanAnalysis.
 *
 * This request only resets the set's analysis and queues the pages
 * (lib/rerun-pages.ts); the workers read them, and the page follows their
 * progress by polling. Answers `{ queued }` at once.
 */
export async function POST(request: Request) {
  const { noteSetId, fileIds } = (await request.json()) as {
    noteSetId: string
    fileIds?: string[]
  }

  if (!noteSetId) {
    return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  }

  const orgId = await requireEditableNoteSetOrResponse(noteSetId)
  if (orgId instanceof Response) return orgId

  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { id: true },
  })
  if (!noteSet) {
    return Response.json({ error: "Note set not found" }, { status: 404 })
  }
  const loggedFileIds = Array.isArray(fileIds) ? fileIds.filter((id) => typeof id === "string").slice(0, 2000) : []
  await recordManualAction({
    action: "set.reextract",
    orgId,
    noteSetId,
    fileIds: loggedFileIds,
    seen: await observe(noteSetId, loggedFileIds),
  })

  // Any file with a raw blob is a candidate, whatever its status: a page
  // left `failed` by an earlier run is read again too.
  const targetFileIds = fileIds && fileIds.length > 0 ? fileIds : null
  const baseWhere = and(eq(files.noteSetId, noteSetId), isNotNull(files.rawBlobUrl))
  const validFiles = await db
    .select({ id: files.id })
    .from(files)
    .where(
      targetFileIds
        ? and(baseWhere, inArray(files.id, targetFileIds))
        : baseWhere,
    )

  if (validFiles.length === 0) {
    return Response.json({ message: "No files to reprocess" })
  }

  // Flip the note-set's pipeline status first: the client starts
  // polling noteSets.pipelineStatus immediately after the click, and
  // anything slower would let the first poll read a stale "done" and
  // snap the UI back to the idle state.
  await db
    .update(noteSets)
    .set({ pipelineStatus: "file_processing", updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  // The pages go back in the pull queue to be read from their raw scans, and
  // the workers read them: the web machine runs no orient, clean or OCR
  // (docs/spec.md, *Fast requests on the web machine*). Queued before the
  // reset below, so a ready-check that runs meanwhile sees pages waiting and
  // starts no Phase 2 on the old readings. The drain that finishes the last
  // page starts Phase 2.
  const queued = await queuePagesForRerun(
    noteSetId,
    validFiles.map((f) => f.id),
    "raw",
  )
  if (queued.length === 0) {
    return Response.json({ message: "No files to reprocess" })
  }

  // Abort any in-progress pipeline
  await abortPipelineRun(noteSetId, orgId)

  // Delete note-set-level stage_runs (they'll be re-created)
  await db
    .delete(stageRuns)
    .where(
      and(
        eq(stageRuns.noteSetId, noteSetId),
        isNull(stageRuns.fileId),
      ),
    )

  // Clear the duplicate links: dedupe works them out again. The older
  // versions of a page a person took off its voice keep theirs.
  await clearDuplicateLinks(noteSetId)

  // Clear auto-assigned page categories only; manual overrides survive.
  await db
    .update(files)
    .set({
      pageCategory: null,
      pageCategorySource: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        notIgnoredByHand,
        sql`(${files.pageCategorySource} IS NULL OR ${files.pageCategorySource} = 'auto')`,
      ),
    )

  // Same for auto-assigned instruments.
  await db
    .update(files)
    .set({
      assignedInstrument: null,
      assignedInstrumentSource: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        notIgnoredByHand,
        sql`(${files.assignedInstrumentSource} IS NULL OR ${files.assignedInstrumentSource} = 'auto')`,
      ),
    )

  // After the reset, so the drain's ready-check finds the set reset.
  const kick = await kickProcessing(noteSetId, orgId)
  log.info("re-extract queued", { noteSetId, pages: queued.length, kick })

  return Response.json({ queued: queued.length })
}
