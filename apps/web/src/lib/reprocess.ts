import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { resetNoteSetAnalysis } from "@/lib/note-set-ready"
import { kickReadyCheck } from "@/lib/ingest-kick"
import { abortPipelineRun } from "@/lib/pipeline-log"
import { isSyncLocked } from "@/lib/sync-lock"

/**
 * Re-run the note-set-level pipeline stages (dedupe → analyze → store)
 * using existing extract results. Aborts any active run, resets stage_runs,
 * and has a worker run it (`kickReadyCheck`).
 */
export async function rerunNoteSetPipeline(noteSetId: string, orgId: string): Promise<void> {
  if (!(await resetForRerun(noteSetId, orgId))) return

  // The ready-check re-creates the note-set stage_runs and runs Phase 2, on
  // a worker in prod: never on the web machine, which this is called from
  // ("Kjør på nytt → Analyse", a page category change).
  kickReadyCheck(noteSetId, orgId)
}

/**
 * The reset alone, with nothing started: for a script on a laptop, which
 * cannot reach the workers. The recovery sweep (lib/ingest-recovery.ts) then
 * starts the analysis on a worker. False when a sync holds the set.
 */
export async function resetForRerun(noteSetId: string, orgId: string): Promise<boolean> {
  // A set the Styreportalen sync holds is left alone (lib/sync-lock.ts).
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { externalIngestStatus: true },
  })
  if (isSyncLocked(set?.externalIngestStatus)) return false

  // Abort any in-progress pipeline for this note set
  await abortPipelineRun(noteSetId, orgId)

  // Drop note-set stage_runs + clear auto duplicate/category/instrument data
  // (manual overrides preserved) so dedupe/analyze write fresh values.
  await resetNoteSetAnalysis(noteSetId)

  // Reset pipeline status
  await db
    .update(noteSets)
    .set({ pipelineStatus: "file_processing", updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
  return true
}

/**
 * Put a failed page back in the queue: the row and its file stages return to
 * `pending`, so the next drain claims it again (the path is idempotent, see
 * docs/spec.md, *Ingestion: pull queue & autoscale*). Returns the set to
 * kick, or null when the file is not failed. The caller kicks, so several
 * pages of one set cost one kick.
 */
export async function resetFailedFile(fileId: string): Promise<string | null> {
  const [row] = await db
    .update(files)
    // A retry by hand starts the crash count over (MAX_PAGE_CRASHES).
    .set({ status: "pending", claimedAt: null, staleClaims: 0, errorMessage: null, updatedAt: new Date() })
    .where(and(eq(files.id, fileId), eq(files.status, "failed")))
    .returning({ noteSetId: files.noteSetId })
  if (!row) return null
  await db
    .update(stageRuns)
    .set({ status: "pending", error: null, updatedAt: new Date() })
    .where(eq(stageRuns.fileId, fileId))
  return row.noteSetId
}

/**
 * Stop all processing of a note set ("Avbryt behandling"), so a set that hangs
 * or runs for nothing can be left in a stable state and run again by hand.
 *
 * - A Phase 2 run stops at its next abort check (`abort_requested`, on any
 *   machine).
 * - Unfinished pages leave the queue: a page that still holds a result from an
 *   earlier extract goes back to `done` with it, any other page is `failed`
 *   ("Avbrutt"), which the per-page retry can put back. A page a worker is on
 *   right now may still finish and land `done`.
 * - Active note-set stages are `failed` and the set's status is `failed`,
 *   so nothing starts again on its own: "Kjør analyse på nytt" does.
 *
 * Returns how many pages were stopped.
 */
export async function abortNoteSetProcessing(noteSetId: string, orgId: string): Promise<number> {
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { id: true },
  })
  if (!set) return 0

  await abortPipelineRun(noteSetId, orgId)

  const unfinished = await db
    .select({
      id: files.id,
      hasResult: sql<boolean>`EXISTS (SELECT 1 FROM stage_runs sr WHERE sr.file_id = files.id
        AND sr.stage = 'extract' AND sr.result IS NOT NULL)`,
    })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), inArray(files.status, ["pending", "processing"])))
  const restored = unfinished.filter((f) => f.hasResult).map((f) => f.id)
  const stopped = unfinished.filter((f) => !f.hasResult).map((f) => f.id)
  const active = inArray(stageRuns.status, ["pending", "processing"])

  if (restored.length > 0) {
    await db
      .update(files)
      // Back to its earlier reading, so a re-run asked for is dropped too.
      .set({ status: "done", claimedAt: null, rerunMode: null, updatedAt: new Date() })
      .where(and(inArray(files.id, restored), inArray(files.status, ["pending", "processing"])))
    await db
      .update(stageRuns)
      .set({ status: "done", updatedAt: new Date() })
      .where(and(inArray(stageRuns.fileId, restored), active))
  }
  if (stopped.length > 0) {
    await db
      .update(files)
      .set({ status: "failed", claimedAt: null, errorMessage: "Avbrutt", updatedAt: new Date() })
      .where(and(inArray(files.id, stopped), inArray(files.status, ["pending", "processing"])))
    await db
      .update(stageRuns)
      .set({ status: "failed", error: "Avbrutt", updatedAt: new Date() })
      .where(and(inArray(stageRuns.fileId, stopped), active))
  }

  // Later stages stay `blocked`, as after any failed run: the ready-check
  // then waits for an explicit re-run.
  await db
    .update(stageRuns)
    .set({ status: "failed", error: "Aborted", updatedAt: new Date() })
    .where(and(eq(stageRuns.noteSetId, noteSetId), isNull(stageRuns.fileId), active))
  await db
    .update(noteSets)
    .set({ pipelineStatus: "failed", updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  return unfinished.length
}
