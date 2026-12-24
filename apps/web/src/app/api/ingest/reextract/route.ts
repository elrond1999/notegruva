import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { dropLastRun } from "@/lib/note-set-ready"
import { abortPipelineRun } from "@/lib/pipeline-log"
import { queuePagesForRerun } from "@/lib/rerun-pages"
import { kickProcessing } from "@/lib/ingest-kick"
import { requireEditableNoteSetOrResponse } from "@/lib/note-set-access"
import { logger } from "@/lib/log"
import { observe, recordManualAction } from "@/lib/manual-actions"
import { eq, and, isNotNull, inArray } from "drizzle-orm"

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
 * This request only drops the set's last run and queues the pages
 * (lib/rerun-pages.ts); the workers read them, and the page follows their
 * progress by polling. The set keeps the result it has until the new one is
 * ready (lib/set-draft.ts). Answers `{ queued }` at once.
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
  // last run is dropped below, so a ready-check that runs meanwhile sees pages waiting and
  // starts no Phase 2 on the old readings. The drain that finishes the last
  // page starts Phase 2.
  const queued = await queuePagesForRerun(
    noteSetId,
    validFiles.map((f) => f.id),
  )
  if (queued.length === 0) {
    return Response.json({ message: "No files to reprocess" })
  }

  // Abort any in-progress pipeline
  await abortPipelineRun(noteSetId, orgId)

  // Before the kick, so the drain's ready-check starts a new run.
  await dropLastRun(noteSetId)
  const kick = await kickProcessing(noteSetId, orgId)
  log.info("re-extract queued", { noteSetId, pages: queued.length, kick })

  return Response.json({ queued: queued.length })
}
