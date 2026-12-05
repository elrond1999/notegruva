import { db, rowsOf } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import { kickProcessing, kickReadyCheck } from "@/lib/ingest-kick"
import { CLAIM_VISIBILITY_TIMEOUT } from "@/lib/ingest-queue"
import { PHASE2_STALE_MS } from "@/lib/note-set-ready"
import { logger } from "@/lib/log"
import { and, eq, gt, isNull, sql } from "drizzle-orm"

const log = logger("ingest")

/**
 * Picks up ingest work that a stopped machine left behind (docs/spec.md,
 * *Deploys and shutdown*), for every org. `sweepBatches` (lib/ingest-batch.ts)
 * does the same for the steps of a batch; this covers any note set:
 *
 * 1. **Pages** still owed work (`pending`, or `processing` with a claim, or
 *    without one its last write, older than `CLAIM_VISIBILITY_TIMEOUT`) in a
 *    set where no page has moved for `idleMs`: nobody is draining it, so
 *    `kickProcessing`.
 * 2. **Phase 2 runs** whose machine died (see `isDeadRun` in
 *    lib/note-set-ready.ts): `kickReadyCheck`, which runs them again.
 * 3. **Lost pokes**: every page is terminal and at least one is `done`, but
 *    Phase 2 never started (the 3 s settle timer died with its machine).
 *
 * Every kick is idempotent, so a set that is in fact fine costs one claim
 * request. Run by the SFTP gateway's minute tick and right after a deploy.
 */

/** No page of the set moved for this long: nobody is draining it. */
export const DEFAULT_IDLE_MS = 2 * 60_000

/** How far back Phase 2 runs and lost pokes are looked for. Older is history. */
const LOOKBACK_MS = 7 * 24 * 60 * 60_000

export interface RecoveryResult {
  /** Sets whose pages were re-kicked. */
  pages: number
  /** Sets whose dead Phase 2 run was re-fired. */
  phase2: number
  /** Sets whose Phase 2 never started and was fired now. */
  lostPokes: number
}

export async function sweepUnfinished(
  opts: { idleMs?: number; now?: Date } = {},
): Promise<RecoveryResult> {
  const now = opts.now ?? new Date()
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS
  const before = (ms: number) => sql.param(new Date(now.getTime() - ms), files.updatedAt)

  const stuckPages = await db
    .select({ noteSetId: files.noteSetId, orgId: noteSets.orgId })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .groupBy(files.noteSetId, noteSets.orgId)
    .having(
      and(
        sql`count(*) FILTER (WHERE ${files.status} = 'pending'
          OR (${files.status} = 'processing'
              AND COALESCE(${files.claimedAt}, ${files.updatedAt}) < ${before(CLAIM_VISIBILITY_TIMEOUT * 1000)})) > 0`,
        // With no idle window (right after a deploy) any queued set counts.
        idleMs > 0 ? sql`max(${files.updatedAt}) < ${before(idleMs)}` : undefined,
      ),
    )
  for (const set of stuckPages) await kickProcessing(set.noteSetId, set.orgId)

  const deadRuns = await db
    .select({ noteSetId: noteSets.id, orgId: noteSets.orgId })
    .from(stageRuns)
    .innerJoin(noteSets, eq(noteSets.id, stageRuns.noteSetId))
    .where(and(isNull(stageRuns.fileId), gt(stageRuns.createdAt, new Date(now.getTime() - LOOKBACK_MS))))
    .groupBy(noteSets.id, noteSets.orgId)
    .having(
      and(
        sql`count(*) FILTER (WHERE ${stageRuns.status} IN ('pending', 'processing', 'blocked')) > 0`,
        sql`count(*) FILTER (WHERE ${stageRuns.status} = 'failed') = 0`,
        sql`max(${stageRuns.updatedAt}) < ${before(PHASE2_STALE_MS)}`,
      ),
    )
  for (const set of deadRuns) kickReadyCheck(set.noteSetId, set.orgId)

  // A lost poke: the set is `file_processing` with every page terminal, no
  // Phase 2 run is active, and the ready-check would start one: there is no
  // run yet, a page reached `done` after the last run ended, or pages were
  // moved in (`pages_added_at`) after it started. The last of those happened
  // over `idleMs` ago, so its settle timer should long have fired. Without the
  // last two, a merge or page move into an older set whose poke went missing
  // stayed "Behandles..." for good (set 1xGSfT6r4qJ_eI8vLKKHW, 2026-12-04).
  // A batch's staging set is never analyzed itself (sweepBatches owns it).
  const lastRunStart = sql`(SELECT min(sr.created_at) FROM stage_runs sr WHERE sr.note_set_id = ${noteSets.id} AND sr.file_id IS NULL)`
  const lastRunEnd = sql`(SELECT max(sr.updated_at) FROM stage_runs sr WHERE sr.note_set_id = ${noteSets.id} AND sr.file_id IS NULL)`
  const lastDone = sql`max(${files.updatedAt}) FILTER (WHERE ${files.status} = 'done')`
  const lastChange = sql`GREATEST(max(${files.updatedAt}), max(${noteSets.pagesAddedAt}))`
  const lostPokes = await db
    .select({ noteSetId: noteSets.id, orgId: noteSets.orgId })
    .from(noteSets)
    .innerJoin(files, eq(files.noteSetId, noteSets.id))
    .where(
      and(
        eq(noteSets.pipelineStatus, "file_processing"),
        sql`NOT EXISTS (SELECT 1 FROM stage_runs sr WHERE sr.note_set_id = ${noteSets.id} AND sr.file_id IS NULL
          AND sr.status IN ('pending', 'processing', 'blocked'))`,
        sql`NOT EXISTS (SELECT 1 FROM ingest_batches b WHERE b.staging_note_set_id = ${noteSets.id})`,
      ),
    )
    .groupBy(noteSets.id, noteSets.orgId)
    .having(
      and(
        sql`count(*) FILTER (WHERE ${files.status} IN ('pending', 'processing')) = 0`,
        sql`count(*) FILTER (WHERE ${files.status} = 'done') > 0`,
        sql`(${lastRunStart} IS NULL
          OR ${lastDone} > ${lastRunEnd}
          OR max(${noteSets.pagesAddedAt}) > ${lastRunStart})`,
        sql`${lastChange} < ${before(DEFAULT_IDLE_MS)}`,
        sql`${lastChange} > ${before(LOOKBACK_MS)}`,
      ),
    )
  for (const set of lostPokes) kickReadyCheck(set.noteSetId, set.orgId)

  const result = { pages: stuckPages.length, phase2: deadRuns.length, lostPokes: lostPokes.length }
  if (result.pages + result.phase2 + result.lostPokes > 0) {
    log.info("recovery sweep re-kicked unfinished work", { ...result })
  }
  return result
}

/** A write this recent means ingest work may still need the minute tick.
 *  Longer than every wait the sweeps act on (2 min idle or stale, the
 *  claim timeout), so a lost step is still caught at minute pace. */
export const ACTIVE_WINDOW_MS = 15 * 60_000

/**
 * Whether the sweep should keep ticking every minute: a batch is open, or a
 * batch, page, set or stage run changed within `ACTIVE_WINDOW_MS`. When it
 * answers false the SFTP gateway backs off, so the web app and the database
 * can sleep between uploads (a serverless database bills every hour it is awake;
 * docs/spec.md, *Batch ingestion* → *The sweep*).
 */
export async function hasRecentIngestWork(): Promise<boolean> {
  const window = sql`now() - make_interval(secs => ${ACTIVE_WINDOW_MS / 1000})`
  const result = await db.execute(sql`
    SELECT 1 WHERE
         EXISTS (SELECT 1 FROM ingest_batches WHERE status = 'open'
                   OR created_at > ${window} OR closed_at > ${window} OR grouped_at > ${window})
      OR EXISTS (SELECT 1 FROM files WHERE updated_at > ${window})
      OR EXISTS (SELECT 1 FROM note_sets WHERE updated_at > ${window})
      OR EXISTS (SELECT 1 FROM stage_runs WHERE updated_at > ${window})`)
  return rowsOf(result).length > 0
}
