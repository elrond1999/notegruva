import { db } from "@/db/index"
import type { DbOrTx } from "@/lib/move-once"
import { notIgnoredByHand } from "@/lib/detect-ignored"
import { files, stageRuns, noteSets } from "@/db/schema"
import { pipeline } from "@notegruva/core/pipeline"
import { createId } from "@/lib/ids"
import { and, eq, gt, inArray, isNull, notInArray, sql } from "drizzle-orm"
import { runDedupe } from "@/lib/run-dedupe"
import { pipelineLog, registerPipelineRun, unregisterPipelineRun } from "@/lib/pipeline-log"
import { logger } from "@/lib/log"
import { findBatchByStagingSet, groupBatch } from "@/lib/ingest-grouping"
import { maybeNotifyBatch, notifyBatchNow } from "@/lib/batch-notify"
import { startMusicPass } from "@/lib/music-pass"
import { requestMusicReference } from "@/lib/music-reference"
import { checkForDuplicateSet } from "@/lib/note-set-duplicates"
import { isShuttingDown } from "@/lib/shutdown"
import { holdBusy } from "@/lib/process-busy"
import { isSyncLocked } from "@/lib/sync-lock"
import { keptVersionIds } from "@/lib/later-scan"
import { requeueEditedPages } from "@/lib/image-edits"

const log = logger("pipeline")

/**
 * How long to wait after the last file completes before starting the
 * note-set pipeline. Each new call resets the timer, so the pipeline
 * only fires once uploads have "settled".
 */
const SETTLE_MS = 3_000
let settleMs = SETTLE_MS

/** Test seam: a shorter settle period (none = back to the default). */
export function __setSettleMsForTests(ms?: number): void {
  settleMs = ms ?? SETTLE_MS
}

/**
 * How long an "uploads in flight" heartbeat keeps the note-set pipeline gated.
 * The client refreshes the gate (see /api/ingest/uploading) more often than
 * this while a batch is uploading; the window outlives a normal inter-file lull
 * so Phase 2 doesn't fire on a partial set, and auto-expires if the client
 * goes away. Must exceed the client heartbeat interval.
 */
export const UPLOAD_GATE_TTL_MS = 30_000

/**
 * A running Phase 2 touches its note-set stage_runs this often, so other
 * machines can tell a live run from one whose machine went away.
 */
const PHASE2_HEARTBEAT_MS = 20_000

/**
 * Phase 2 stage_runs that are still active but untouched for this long lost
 * their machine (a deploy, a crash): the next ready-check runs Phase 2 again.
 * Several heartbeats long, so a slow database write never looks like a death.
 */
export const PHASE2_STALE_MS = 2 * 60_000

const ACTIVE_STAGE_STATUSES = ["pending", "processing", "blocked"] as const

/**
 * Pending ready-checks. Each holds the process busy (lib/process-busy.ts) from
 * the moment it is scheduled to the end of the Phase 2 it starts, so a worker
 * machine never stops itself in between (lib/worker-loop.ts).
 */
const settleTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; release: () => void }>()

/**
 * Schedule a note-set pipeline check after a settle period.
 * Repeated calls for the same noteSetId reset the timer so the
 * pipeline waits until no more files are finishing.
 */
export function checkNoteSetReady(noteSetId: string, orgId: string): void {
  const existing = settleTimers.get(noteSetId)
  if (existing) clearTimeout(existing.timer)
  const release = existing?.release ?? holdBusy()

  settleTimers.set(noteSetId, {
    release,
    timer: setTimeout(() => {
      settleTimers.delete(noteSetId)
      startPipelineIfReady(noteSetId, orgId)
        .catch((err) => {
          log.error("ready-check failed", err, { noteSetId })
        })
        .finally(release)
    }, settleMs),
  })
}

/**
 * Immediately run the ready-check + pipeline start, awaiting the full
 * dedupe → analyze → store chain. Skips the settle timer and the upload
 * gate, for a caller that already knows every file is final and wants to
 * wait for Phase 2 (the DB tests). Runs in the calling process, so app code
 * on the web machine never calls it: it uses `kickReadyCheck`.
 */
export async function startNoteSetPipeline(noteSetId: string, orgId: string): Promise<void> {
  const existing = settleTimers.get(noteSetId)
  if (existing) {
    clearTimeout(existing.timer)
    existing.release()
    settleTimers.delete(noteSetId)
  }
  // The caller knows state is final and this is no upload batch, so the
  // upload gate is bypassed.
  await startPipelineIfReady(noteSetId, orgId, { ignoreUploadGate: true })
}

/** Test seam: cancel pending settle timers so they don't fire across tests. */
export function __clearSettleTimersForTests(): void {
  for (const t of settleTimers.values()) {
    clearTimeout(t.timer)
    t.release()
  }
  settleTimers.clear()
}

/**
 * Run the actual ready-check and start the pipeline if all files are done.
 * Awaits dedupe → analyze → store so callers can wait for the full
 * note-set pipeline to complete. Exported for tests; production code reaches it
 * through `checkNoteSetReady` / `startNoteSetPipeline`.
 *
 * Robust against the multi-file-upload race (Phase 2 firing on a partial set):
 * (1) the **upload gate** defers while the client signals uploads are in
 * flight; (2) it is **re-runnable** — if files complete after a prior Phase 2
 * run (a straggler drain, a second drop, or a run that slipped through the
 * gate), it resets and re-runs so the final state always reflects every file.
 */
export async function startPipelineIfReady(
  noteSetId: string,
  orgId: string,
  opts: { ignoreUploadGate?: boolean } = {},
): Promise<void> {
  const lastFileStage = pipeline.fileStages[pipeline.fileStages.length - 1]

  // A stopping machine starts no Phase 2: it would be cut off. The sweep
  // starts it elsewhere (lib/ingest-recovery.ts).
  if (isShuttingDown()) return

  // A set the Styreportalen sync holds is left alone (lib/sync-lock.ts):
  // Phase 2 would rewrite it under the upload.
  const held = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { externalIngestStatus: true },
  })
  if (isSyncLocked(held?.externalIngestStatus)) {
    pipelineLog("ready-check", noteSetId, "held by the Styreportalen sync, not analyzed")
    return
  }

  // Upload gate: while the client is still uploading a batch, defer so Phase 2
  // can't fire on a partial set. The /api/ingest/uploading clear (and a drain
  // completion after the window lapses) re-triggers this check.
  if (!opts.ignoreUploadGate) {
    const ns = await db
      .select({ uploadingUntil: noteSets.uploadingUntil })
      .from(noteSets)
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
      .then((r) => r[0])
    if (ns?.uploadingUntil && ns.uploadingUntil.getTime() > Date.now()) {
      pipelineLog("ready-check", noteSetId, "uploads in flight, deferring note-set pipeline")
      return
    }
  }

  const fileCountResult = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(files)
    .where(eq(files.noteSetId, noteSetId))
  const totalFiles = fileCountResult[0]?.count ?? 0

  if (totalFiles === 0) return

  // Wait until every file has reached a *terminal* state. A failed file
  // (e.g. a transient DB/processing error) counts as terminal — we must not
  // gate on "all files done", or one bad page wedges the whole note-set
  // pipeline at file_processing forever. dedupe/analyze already operate only
  // on status='done' files, so failed ones are simply excluded downstream.
  const activeCountResult = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        sql`${files.status} IN ('pending', 'processing')`,
      ),
    )
  const activeFiles = activeCountResult[0]?.count ?? 0
  if (activeFiles > 0) {
    pipelineLog("ready-check", noteSetId, `${activeFiles} files still active, waiting`)
    return
  }

  // A batch's staging set is not analyzed as one set: once the batch is
  // closed and every page is terminal, it is grouped into one set per song,
  // and each of those runs its own Phase 2 (lib/ingest-grouping.ts). Pages
  // grouping could not place stay in the staging set, which is then a holder
  // of unsorted pages (lib/staging-sets.ts), never a note set to analyze.
  const batch = await findBatchByStagingSet(noteSetId)
  if (batch && batch.status !== "grouped") {
    if (batch.status === "open") {
      pipelineLog("ready-check", noteSetId, "SFTP batch still open, deferring")
      return
    }
    const setIds = await groupBatch(batch.id, orgId)
    for (const id of setIds ?? []) checkNoteSetReady(id, orgId)
    // The pages grouping left unsorted get one more chance, by their music
    // (lib/music-pass.ts). It reads pages on another machine and takes
    // minutes, so nothing here waits for it, and it never fails the batch.
    if (setIds && setIds.length > 0) startMusicPass(batch.id, orgId)
    // Nothing to analyze, so no set's run will send the batch's email: do
    // it here, so the unsorted pages are not forgotten.
    if (setIds && setIds.length === 0) await notifyBatchNow(batch.id)
    return
  }
  if (batch && batch.unsortedPages > 0) {
    pipelineLog("ready-check", noteSetId, "holds the batch's unsorted pages, not analyzed")
    return
  }

  // Every file is now done or failed. Need at least one that finished its
  // last stage for the note-set pipeline to have anything to work with.
  const doneCountResult = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(stageRuns)
    .where(
      and(
        eq(stageRuns.noteSetId, noteSetId),
        eq(stageRuns.stage, lastFileStage.name),
        eq(stageRuns.status, "done"),
        sql`${stageRuns.fileId} IS NOT NULL`,
      ),
    )
  const doneFiles = doneCountResult[0]?.count ?? 0

  if (doneFiles === 0) {
    pipelineLog("ready-check", noteSetId, `0/${totalFiles} files completed, marking note set failed`)
    await db
      .update(noteSets)
      .set({ pipelineStatus: "failed", updatedAt: new Date() })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
    await maybeNotifyBatch(noteSetId)
    return
  }

  if (doneFiles < totalFiles) {
    pipelineLog("ready-check", noteSetId, `${doneFiles}/${totalFiles} files done (${totalFiles - doneFiles} failed), proceeding with successful files`)
  }

  // A prior note-set pipeline run may already exist. Decide whether to skip,
  // wait, or re-run (the re-runnable safety net).
  const existingStages = await db
    .select({ status: stageRuns.status, createdAt: stageRuns.createdAt, updatedAt: stageRuns.updatedAt })
    .from(stageRuns)
    .where(and(eq(stageRuns.noteSetId, noteSetId), isNull(stageRuns.fileId)))

  if (existingStages.length > 0 && isDeadRun(existingStages)) {
    // The run's machine went away mid-run (a deploy, a crash): its rows are
    // still active but nobody heartbeats them. Run Phase 2 again from the
    // start; its stages are idempotent. Logged as a warning so a run that
    // keeps killing its machine shows up in alerting.
    log.warn("Phase 2 run lost its machine, running it again", { noteSetId })
    await resetNoteSetAnalysis(noteSetId)
  } else if (existingStages.length > 0) {
    // A run is underway (or queued) — let it finish; it re-arms this check when
    // it completes, catching anything that landed during the run. A failed run
    // also leaves later stages `blocked`; it waits for an explicit re-run.
    const anyActive = existingStages.some((s) => isActiveStage(s.status))
    if (anyActive) return

    // The previous run is terminal. Re-run only if files reached `done` after
    // it finished (a straggler drain, or a second drop), or pages were added
    // to the set after it started (a merge or a page move, which stamp
    // `pages_added_at`; the moved rows' own timestamps are not enough, since
    // a run on a target that was mid-merge ends after them). Otherwise the
    // current state already reflects every page and there's nothing to do.
    const lastRunAt = existingStages.reduce(
      (max, s) => (s.updatedAt > max ? s.updatedAt : max),
      existingStages[0].updatedAt,
    )
    const lastRunStartedAt = existingStages.reduce(
      (min, s) => (s.createdAt < min ? s.createdAt : min),
      existingStages[0].createdAt,
    )
    const newDone = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(files)
      .where(
        and(
          eq(files.noteSetId, noteSetId),
          eq(files.status, "done"),
          gt(files.updatedAt, lastRunAt),
        ),
      )
      .then((r) => r[0]?.count ?? 0)
    const pagesAddedAt = await db
      .select({ pagesAddedAt: noteSets.pagesAddedAt })
      .from(noteSets)
      .where(eq(noteSets.id, noteSetId))
      .then((r) => r[0]?.pagesAddedAt ?? null)
    const pagesAdded = pagesAddedAt !== null && pagesAddedAt > lastRunStartedAt
    if (newDone === 0 && !pagesAdded) return

    pipelineLog(
      "ready-check",
      noteSetId,
      pagesAdded
        ? `pages added since last run, re-running note-set pipeline`
        : `${newDone} files completed since last run, re-running note-set pipeline`,
    )
    await resetNoteSetAnalysis(noteSetId)
    // fall through to recreate stages + run
  }

  // Pages whose image was edited by hand are read again first, on the
  // workers (lib/image-edits.ts). The drain that finishes the last of them
  // runs this check again, and by then their stamps are cleared.
  const requeued = await requeueEditedPages(noteSetId)
  if (requeued > 0) {
    pipelineLog("ready-check", noteSetId, `${requeued} edited pages queued to be read again first`)
    await db
      .update(noteSets)
      .set({ pipelineStatus: "file_processing", updatedAt: new Date() })
      .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
    // Loaded here: ingest-kick imports this module.
    const { kickProcessing } = await import("@/lib/ingest-kick")
    await kickProcessing(noteSetId, orgId)
    return
  }

  // A set's first run has no earlier run to reset, but its pages may come from
  // a set that was analyzed (a move, a split, the staging area) and bring that
  // set's duplicate links along. Dedupe leaves a linked copy out, so a wrong
  // link would stay: on 2026-11-24 "2ND Bb CLARINET" stayed hidden behind the
  // 3rd in a set made by "Flytt til nytt notesett".
  if (existingStages.length === 0) await clearDuplicateLinks(noteSetId)

  // Create note-set-level stage_runs
  for (const stage of pipeline.noteSetStages) {
    await db.insert(stageRuns).values({
      id: createId(),
      stage: stage.name,
      noteSetId,
      status: stage.dependsOn.length === 0 ? "pending" : "blocked",
    })
  }

  await db
    .update(noteSets)
    .set({ pipelineStatus: "deduping", updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  pipelineLog("ready-check", noteSetId, "files settled, starting note-set pipeline")

  // Register an AbortController for this pipeline run
  const signal = await registerPipelineRun(noteSetId, orgId)
  const stopHeartbeat = heartbeatPhase2(noteSetId)

  let aborted = false
  try {
    // Dedupe chains into analyze → store
    await runDedupe(noteSetId, signal, orgId)
  } catch (err) {
    if (signal.aborted) {
      aborted = true
      pipelineLog("dedupe", noteSetId, "aborted")
    } else {
      log.error("dedupe failed", err, { noteSetId })
    }
  } finally {
    stopHeartbeat()
    unregisterPipelineRun(noteSetId)
  }

  // Re-arm the ready-check: files may have finished draining *during* this run
  // (the drain that emptied while we were deduping/analyzing). The re-runnable
  // branch above re-runs only if new files completed after this run's stages,
  // and returns immediately once stable — so this converges, it doesn't loop.
  // Skip when aborted (a newer run already took over).
  if (!aborted) {
    // Analysis may show this is a song grouping split, or one that exists:
    // the set then goes to "Trenger tilsyn". Only sets of one SFTP batch are
    // merged unasked; that re-arms the ready-check of the set that got the
    // pages, and that run sends the email.
    if ((await checkForDuplicateSet(noteSetId, orgId)) === "merged") return
    // Two of its voices are read, for stray pages to be compared with
    // (lib/music-reference.ts). The sweep does the work.
    await requestMusicReference(noteSetId, orgId)
    // The last set of an SFTP batch to finish sends the batch's email.
    await maybeNotifyBatch(noteSetId)
    checkNoteSetReady(noteSetId, orgId)
  }
}

function isActiveStage(status: string): boolean {
  return (ACTIVE_STAGE_STATUSES as readonly string[]).includes(status)
}

/**
 * A Phase 2 run whose machine went away: some rows still active, none failed
 * (a failed stage leaves the later ones `blocked` on purpose), and no row
 * touched for `PHASE2_STALE_MS`. A live run heartbeats its active rows.
 */
export function isDeadRun(
  stages: { status: string; updatedAt: Date }[],
  now: number = Date.now(),
): boolean {
  if (!stages.some((s) => isActiveStage(s.status))) return false
  if (stages.some((s) => s.status === "failed")) return false
  const lastTouched = Math.max(...stages.map((s) => s.updatedAt.getTime()))
  return now - lastTouched > PHASE2_STALE_MS
}

/**
 * Keep a running Phase 2's active stage_runs fresh, so `isDeadRun` tells it
 * apart from a run whose machine died. Returns the stop function.
 */
function heartbeatPhase2(noteSetId: string): () => void {
  const timer = setInterval(() => {
    db.update(stageRuns)
      .set({ updatedAt: new Date() })
      .where(
        and(
          eq(stageRuns.noteSetId, noteSetId),
          isNull(stageRuns.fileId),
          inArray(stageRuns.status, [...ACTIVE_STAGE_STATUSES]),
        ),
      )
      .catch((err: unknown) => {
        // One missed beat is harmless: the stale window is several beats.
        log.warn("Phase 2 heartbeat failed", { noteSetId, error: err instanceof Error ? err.message : String(err) })
      })
  }, PHASE2_HEARTBEAT_MS)
  timer.unref()
  return () => clearInterval(timer)
}

/**
 * Clear the set's duplicate links before a run, so dedupe works them out
 * again. One kind of link stays: a copy that was already a version of a page
 * when a person marked that page, as needing a new scan or as off its voice
 * (`keptVersionIds` in lib/later-scan.ts). The pipeline cannot be trusted to
 * find such a copy again as the older version: it could come back as a page
 * of its own, or as the version in use. `run-dedupe.ts` leaves a copy that
 * still has a link out of the stage.
 */
export async function clearDuplicateLinks(noteSetId: string): Promise<void> {
  const rows = await db
    .select({
      id: files.id,
      duplicateOfId: files.duplicateOfId,
      pageCategory: files.pageCategory,
      pageCategorySource: files.pageCategorySource,
      voiceUnassignedAt: files.voiceUnassignedAt,
      rescanRequestedAt: files.rescanRequestedAt,
      createdAt: files.createdAt,
    })
    .from(files)
    .where(eq(files.noteSetId, noteSetId))
  const kept = keptVersionIds(rows)

  await db
    .update(files)
    .set({ duplicateOfId: null, updatedAt: new Date() })
    .where(
      kept.length > 0
        ? and(eq(files.noteSetId, noteSetId), notInArray(files.id, kept))
        : eq(files.noteSetId, noteSetId),
    )
}

/**
 * Reset note-set analysis so the pipeline can run fresh over the full file set:
 * drop the note-set stage_runs and clear auto-set duplicate flags + page
 * categories + instrument assignments (manual overrides preserved, and the
 * links `clearDuplicateLinks` keeps). Shared by the re-runnable ready-check
 * and the explicit reprocess path.
 */
export async function resetNoteSetAnalysis(noteSetId: string): Promise<void> {
  await db
    .delete(stageRuns)
    .where(and(eq(stageRuns.noteSetId, noteSetId), isNull(stageRuns.fileId)))

  await clearDuplicateLinks(noteSetId)

  await db
    .update(files)
    .set({ pageCategory: null, pageCategorySource: null, updatedAt: new Date() })
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        notIgnoredByHand,
        sql`(${files.pageCategorySource} IS NULL OR ${files.pageCategorySource} = 'auto')`,
      ),
    )

  await db
    .update(files)
    .set({ assignedInstrument: null, assignedInstrumentSource: null, updatedAt: new Date() })
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        notIgnoredByHand,
        sql`(${files.assignedInstrumentSource} IS NULL OR ${files.assignedInstrumentSource} = 'auto')`,
      ),
    )
}


/**
 * Pages of another set were moved into `noteSetId` (a merge, or a page move):
 * stamp `pages_added_at`, which the derived status and the re-runnable
 * ready-check read (moved pages keep their old `created_at`), and put a
 * finished set back in `file_processing`, so it shows as processing until
 * the re-analysis the caller kicks has run over every page (the cover,
 * overview and voices are picked again from all of them). A set mid-run is
 * left in its state: that run re-arms the ready-check when it ends, and the
 * stamp makes that check re-run.
 */
export async function stampPagesAdded(noteSetId: string, now = new Date(), on: DbOrTx = db): Promise<void> {
  await on
    .update(noteSets)
    .set({
      pagesAddedAt: now,
      pipelineStatus: sql`CASE WHEN ${noteSets.pipelineStatus} IN ('done', 'failed') THEN 'file_processing'::note_set_pipeline_status ELSE ${noteSets.pipelineStatus} END`,
      updatedAt: now,
    })
    .where(eq(noteSets.id, noteSetId))
}
