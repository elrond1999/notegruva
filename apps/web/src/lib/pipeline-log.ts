import { db } from "@/db/index"
import { noteSets, stageRuns } from "@/db/schema"
import { recordTiming } from "@notegruva/telemetry"
import { and, eq, notInArray, sql } from "drizzle-orm"

/** Structured pipeline logging for diagnostics. */
export function pipelineLog(
  stage: string,
  noteSetId: string,
  message: string,
  extra?: Record<string, unknown>,
) {
  const entry = {
    ts: new Date().toISOString(),
    pipeline: stage,
    noteSetId: noteSetId.slice(0, 8),
    message,
    ...extra,
  }
  console.log(`[pipeline] ${JSON.stringify(entry)}`)
}

/** Time an async operation and log its duration. */
export async function pipelineTimed<T>(
  stage: string,
  noteSetId: string,
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  const start = performance.now()
  pipelineLog(stage, noteSetId, `${label} started`)
  try {
    const result = await fn()
    const ms = Math.round(performance.now() - start)
    pipelineLog(stage, noteSetId, `${label} done`, { durationMs: ms })
    recordTiming({ stage, noteSetId, durationMs: ms, success: true, detail: { label } })
    return result
  } catch (err) {
    const ms = Math.round(performance.now() - start)
    pipelineLog(stage, noteSetId, `${label} FAILED`, {
      durationMs: ms,
      error: err instanceof Error ? err.message : String(err),
    })
    recordTiming({
      stage,
      noteSetId,
      durationMs: ms,
      success: false,
      detail: { label, error: err instanceof Error ? err.message : String(err) },
    })
    throw err
  }
}

// ---------------------------------------------------------------------------
// Abort registry — local AbortController map + DB-backed abort flag.
// ---------------------------------------------------------------------------

const activeRuns = new Map<string, AbortController>()

/** Register a new pipeline run: its local AbortController. The database flag was
 *  cleared when the run was opened (`openRun`, lib/note-set-ready.ts). */
export function registerPipelineRun(noteSetId: string): AbortSignal {
  const existing = activeRuns.get(noteSetId)
  if (existing) {
    pipelineLog("abort", noteSetId, "aborting previous run")
    existing.abort()
  }

  const ac = new AbortController()
  activeRuns.set(noteSetId, ac)
  return ac.signal
}

/** Abort a running pipeline. Sets abortRequested in DB + aborts local controller. */
export async function abortPipelineRun(noteSetId: string, orgId: string): Promise<boolean> {
  await db
    .update(noteSets)
    .set({ abortRequested: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  const ac = activeRuns.get(noteSetId)
  if (ac) {
    pipelineLog("abort", noteSetId, "abort requested")
    ac.abort()
    activeRuns.delete(noteSetId)
    return true
  }
  return false
}

/** Clean up the registry entry when a pipeline finishes (success or failure). */
export function unregisterPipelineRun(noteSetId: string): void {
  activeRuns.delete(noteSetId)
}

/** A Phase 2 run as its steps know it: the set, and the stage run they report to. */
export interface RunRef {
  noteSetId: string
  orgId: string
  /** The stage run. Another run of the set deletes it (`dropLastRun`). */
  stageRunId: string
}

/**
 * Say how far the run has come. False when another run took over, or the set
 * went back to waiting for one (a page move): its status is then not this
 * run's to write, and the run must stop.
 */
export async function setRunStatus(
  { noteSetId, orgId, stageRunId }: RunRef,
  pipelineStatus: (typeof noteSets.$inferSelect)["pipelineStatus"],
): Promise<boolean> {
  const updated = await db
    .update(noteSets)
    .set({ pipelineStatus, updatedAt: new Date() })
    .where(
      and(
        eq(noteSets.id, noteSetId),
        eq(noteSets.orgId, orgId),
        sql`EXISTS (SELECT 1 FROM stage_runs sr WHERE sr.id = ${stageRunId})`,
      ),
    )
    .returning({ id: noteSets.id })
  return updated.length > 0
}

/** The run failed or was stopped: its stage and the set say so. The set keeps
 *  the result it had. False when another run took over, as above. */
export async function failRun(run: RunRef, error: string): Promise<boolean> {
  await db
    .update(stageRuns)
    .set({ status: "failed", error, updatedAt: new Date() })
    .where(eq(stageRuns.id, run.stageRunId))
  return setRunStatus(run, "failed")
}

/** Query an org's note sets with an active pipeline (single lightweight query). */
export async function getActiveRuns(
  orgId: string,
): Promise<{ id: string; title: string | null; pipelineStatus: string }[]> {
  return db
    .select({
      id: noteSets.id,
      title: noteSets.title,
      pipelineStatus: noteSets.pipelineStatus,
    })
    .from(noteSets)
    .where(
      and(
        eq(noteSets.orgId, orgId),
        notInArray(noteSets.pipelineStatus, ["done", "failed", "file_processing"]),
      ),
    )
}

// ---------------------------------------------------------------------------
// Throttled abort check — local signal first, then DB (max once per 3s).
// ---------------------------------------------------------------------------

const lastDbCheck = new Map<string, number>()
const DB_CHECK_INTERVAL_MS = 3000

/**
 * Check if the signal is aborted and yield to the event loop.
 * Also periodically checks the DB abort flag for cross-process abort support.
 * Throws if aborted.
 */
export async function checkAborted(signal: AbortSignal, noteSetId: string): Promise<void> {
  // Yield to the event loop so other requests can be served
  await new Promise<void>((resolve) => setTimeout(resolve, 0))

  if (signal.aborted) {
    throw new Error("Pipeline aborted")
  }

  // Throttled DB check
  const now = Date.now()
  const last = lastDbCheck.get(noteSetId) ?? 0
  if (now - last >= DB_CHECK_INTERVAL_MS) {
    lastDbCheck.set(noteSetId, now)
    const row = await db.query.noteSets.findFirst({
      where: eq(noteSets.id, noteSetId),
      columns: { abortRequested: true },
    })
    if (row?.abortRequested) {
      // Sync: abort the local controller too
      const ac = activeRuns.get(noteSetId)
      if (ac) {
        ac.abort()
        activeRuns.delete(noteSetId)
      }
      lastDbCheck.delete(noteSetId)
      throw new Error("Pipeline aborted")
    }
  }
}
