import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { pipeline } from "@notegruva/core/pipeline"
import { SYNC_LOCKED_STATUSES } from "@/lib/sync-lock"
import { and, eq, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm"

/**
 * Note sets that wait for their analysis (Phase 2) and have nobody on it: the
 * set is `file_processing` with every page terminal, no Phase 2 run is active,
 * and the ready-check would start one. That is the state a set is in from the
 * moment a member moves a page or asks for a new analysis until a worker
 * starts it, so a set that stays in it lost its wake-up call.
 *
 * Two readers, with different patience: a running worker looks every few
 * seconds and takes what it finds (`claimWaitingSets`, lib/worker-loop.ts),
 * and the recovery sweep pokes what is left after minutes
 * (lib/ingest-recovery.ts), for when no worker runs at all. After a page move
 * the web machine looks too, once (`analyzeWhenStill`, lib/ingest-kick.ts),
 * for when every worker is busy reading pages.
 */

/** How far back lost work is looked for. Older is history. */
export const LOOKBACK_MS = 7 * 24 * 60 * 60_000

/**
 * How long a set must have been still before a worker takes it by itself.
 * Longer than the ready-check's settle time (3 s, lib/note-set-ready.ts), so a
 * set whose wake-up call did arrive is normally started by that call.
 */
export const WAITING_SET_MS = 5_000

/** A page is read when its last stage is done. */
const LAST_FILE_STAGE = pipeline.fileStages[pipeline.fileStages.length - 1].name

/** How many waiting sets a worker takes at a time: each analysis runs at once. */
const CLAIM_LIMIT = 5

export interface WaitingSet {
  noteSetId: string
  orgId: string
}

/**
 * Sets whose Phase 2 never started and where nothing changed for `idleMs`,
 * the longest waiting first.
 *
 * "Still" counts from the last change to a page, the last page moved in, or
 * the last time a new analysis was asked for (`abort_requested`, which stands
 * until the run starts). A re-run changes no page before it is done, so the
 * pages alone would call a set still that somebody just moved a page out of.
 *
 * The ready-check would start a run when there is none yet, when a page
 * was read after the last run ended, or when pages were moved in
 * (`pages_added_at`) after it started. Without the last two, a merge or page
 * move into an older set whose poke went missing stayed "Behandles..." for
 * good (a set in prod, 2026-12-04). A batch's staging set is never analyzed
 * itself (`sweepBatches` owns it), a set the Styreportalen sync holds waits
 * for the sync, and one with an upload in flight waits for the upload.
 */
export async function findWaitingSets(
  opts: { idleMs: number; now?: Date; limit?: number; skip?: readonly string[]; only?: readonly string[] },
): Promise<WaitingSet[]> {
  const now = opts.now ?? new Date()
  const before = (ms: number) => sql.param(new Date(now.getTime() - ms), files.updatedAt)
  const lastRunStart = sql`(SELECT min(sr.created_at) FROM stage_runs sr WHERE sr.note_set_id = ${noteSets.id} AND sr.file_id IS NULL)`
  const lastRunEnd = sql`(SELECT max(sr.updated_at) FROM stage_runs sr WHERE sr.note_set_id = ${noteSets.id} AND sr.file_id IS NULL)`
  const lastRead = sql`(SELECT max(sr.updated_at) FROM stage_runs sr WHERE sr.note_set_id = ${noteSets.id} AND sr.file_id IS NOT NULL
    AND sr.stage = ${LAST_FILE_STAGE} AND sr.status = 'done')`
  const lastChange = sql`GREATEST(max(${files.updatedAt}), max(${noteSets.pagesAddedAt}), max(${noteSets.abortRequested}))`
  const query = db
    .select({ noteSetId: noteSets.id, orgId: noteSets.orgId })
    .from(noteSets)
    .innerJoin(files, eq(files.noteSetId, noteSets.id))
    .where(
      and(
        eq(noteSets.pipelineStatus, "file_processing"),
        notInArray(noteSets.externalIngestStatus, [...SYNC_LOCKED_STATUSES]),
        or(isNull(noteSets.uploadingUntil), lte(noteSets.uploadingUntil, now)),
        opts.skip && opts.skip.length > 0 ? notInArray(noteSets.id, [...opts.skip]) : undefined,
        opts.only ? inArray(noteSets.id, [...opts.only]) : undefined,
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
          OR ${lastRead} > ${lastRunEnd}
          OR max(${noteSets.pagesAddedAt}) > ${lastRunStart})`,
        sql`${lastChange} < ${before(opts.idleMs)}`,
        sql`${lastChange} > ${before(LOOKBACK_MS)}`,
      ),
    )
    .orderBy(lastChange)
  return opts.limit === undefined ? query : query.limit(opts.limit)
}

/**
 * Take waiting sets for this process. Several idle workers look at the same
 * time, and two of them must not analyze one set, so a set is claimed by
 * moving its `updated_at`: the second worker's update finds it fresh and
 * takes nothing. A claim whose worker dies is free again `WAITING_SET_MS` later.
 */
export async function claimWaitingSets(
  opts: { now?: Date; skip?: readonly string[] } = {},
): Promise<WaitingSet[]> {
  const now = opts.now ?? new Date()
  const waiting = await findWaitingSets({ idleMs: WAITING_SET_MS, now, limit: CLAIM_LIMIT, skip: opts.skip })
  if (waiting.length === 0) return []
  return db
    .update(noteSets)
    .set({ updatedAt: now })
    .where(
      and(
        inArray(noteSets.id, waiting.map((set) => set.noteSetId)),
        eq(noteSets.pipelineStatus, "file_processing"),
        lt(noteSets.updatedAt, new Date(now.getTime() - WAITING_SET_MS)),
      ),
    )
    .returning({ noteSetId: noteSets.id, orgId: noteSets.orgId })
}

/** A set this process took is left alone this long, whatever came of it. */
const RETRY_MS = 2 * 60_000

/**
 * What a worker calls when it has nothing else to do: take the waiting sets
 * and start their ready-check. Returns how many it started. A set the
 * ready-check turns down (or fails on) still looks like it waits, so each
 * process tries a set once per `RETRY_MS`: without that, one such set would
 * keep a worker machine running for hours.
 */
export function createWaitingSetTaker(deps: {
  start: (noteSetId: string, orgId: string) => void
  claim?: typeof claimWaitingSets
  now?: () => number
}): () => Promise<number> {
  const claim = deps.claim ?? claimWaitingSets
  const now = deps.now ?? Date.now
  const takenAt = new Map<string, number>()
  return async () => {
    const at = now()
    for (const [id, taken] of takenAt) if (at - taken >= RETRY_MS) takenAt.delete(id)
    const sets = await claim({ now: new Date(at), skip: [...takenAt.keys()] })
    for (const set of sets) {
      takenAt.set(set.noteSetId, at)
      deps.start(set.noteSetId, set.orgId)
    }
    return sets.length
  }
}
