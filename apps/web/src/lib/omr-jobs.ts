/**
 * The pages waiting for the OMR service to read their music (`omr_jobs`,
 * docs/spec, *Matching by music*). The music pass queues them
 * (lib/music-pass.ts), the service claims one at a time and answers with the
 * page's bar facts or a failure (`/api/omr/*`).
 *
 * A row stays after the page is read: `done` means its bar facts are stored
 * and the page is not read again.
 */
import { db } from "@/db/index"
import { omrJobs, type OmrJobStatus } from "@/db/schema"
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm"

/** A claim this old was lost (the machine died mid-page) and is given out again. */
export const OMR_CLAIM_STALE_MS = 5 * 60_000
/** A page that was handed out this often and never answered is given up:
 *  it may be what kills the machine, and each try costs machine time. */
export const OMR_MAX_ATTEMPTS = 3

const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) ? result : ((result as { rows?: T[] }).rows ?? [])) as T[]

/** Queue pages for reading. A page that has a row already keeps it. Returns the pages added. */
export async function queueOmrJobs(batchId: string, fileIds: string[]): Promise<string[]> {
  if (fileIds.length === 0) return []
  const added = await db
    .insert(omrJobs)
    .values(fileIds.map((fileId) => ({ fileId, batchId })))
    .onConflictDoNothing()
    .returning({ fileId: omrJobs.fileId })
  return added.map((r) => r.fileId)
}

export interface OmrClaim {
  /** The page to read, or null when nothing waits. */
  fileId: string | null
  /** Batches a page of which was given up in this call: their reading may be over. */
  gaveUp: string[]
}

/**
 * Hand out the oldest page that waits: a pending one, or one whose claim is
 * stale. `SKIP LOCKED` keeps two callers from taking the same page.
 */
export async function claimOmrJob(now: Date = new Date()): Promise<OmrClaim> {
  const gaveUp: string[] = []
  const stale = new Date(now.getTime() - OMR_CLAIM_STALE_MS)
  for (;;) {
    const [row] = rowsOf<{ file_id: string; batch_id: string; attempts: number }>(
      await db.execute(sql`
        update omr_jobs set status = 'claimed', claimed_at = ${now}, attempts = attempts + 1
        where file_id = (
          select file_id from omr_jobs
          where status = 'pending' or (status = 'claimed' and claimed_at < ${stale})
          order by created_at, file_id
          limit 1
          for update skip locked
        )
        returning file_id, batch_id, attempts
      `),
    )
    if (row === undefined) return { fileId: null, gaveUp }
    if (row.attempts <= OMR_MAX_ATTEMPTS) return { fileId: row.file_id, gaveUp }
    await db
      .update(omrJobs)
      .set({ status: "failed", error: "gave up" })
      .where(eq(omrJobs.fileId, row.file_id))
    gaveUp.push(row.batch_id)
  }
}

/**
 * Close a claimed page as read or failed. Returns its batch, or null when
 * the page has no open claim (answered twice, or its page was deleted).
 */
export async function completeOmrJob(fileId: string, failure: string | null): Promise<string | null> {
  const [row] = await db
    .update(omrJobs)
    .set({ status: failure === null ? "done" : "failed", error: failure })
    .where(and(eq(omrJobs.fileId, fileId), eq(omrJobs.status, "claimed")))
    .returning({ batchId: omrJobs.batchId })
  return row?.batchId ?? null
}

/** Whether the page is handed out to the service right now. */
export async function isClaimed(fileId: string): Promise<boolean> {
  const [row] = await db
    .select({ fileId: omrJobs.fileId })
    .from(omrJobs)
    .where(and(eq(omrJobs.fileId, fileId), eq(omrJobs.status, "claimed")))
  return row !== undefined
}

const waiting = or(eq(omrJobs.status, "pending"), eq(omrJobs.status, "claimed"))

/** A page that has waited this long is given up: the service cannot be
 *  started, or cannot boot. Without this the sweep would try every minute
 *  for ever, and keep the web app awake for it. */
export const OMR_WAIT_MAX_MS = 2 * 60 * 60_000

/**
 * Give up the pages that have waited longer than `OMR_WAIT_MAX_MS`. Returns
 * their batches: the reading of those may be over now.
 */
export async function expireOmrJobs(now: Date = new Date()): Promise<string[]> {
  const before = new Date(now.getTime() - OMR_WAIT_MAX_MS)
  const rows = await db
    .update(omrJobs)
    .set({ status: "failed", error: "expired" })
    .where(and(waiting, lt(omrJobs.createdAt, before)))
    .returning({ batchId: omrJobs.batchId })
  return [...new Set(rows.map((r) => r.batchId))]
}


/** How many of a batch's pages still wait to be read. */
export async function countWaiting(batchId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(omrJobs)
    .where(and(eq(omrJobs.batchId, batchId), waiting))
  return row?.n ?? 0
}

/** Whether any page waits, in any batch: then the machine should be up. */
export async function anyWaiting(): Promise<boolean> {
  const [row] = await db.select({ fileId: omrJobs.fileId }).from(omrJobs).where(waiting).limit(1)
  return row !== undefined
}

/** Of `fileIds`, the pages whose bar facts are stored. */
export async function readPages(fileIds: string[]): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  const rows = await db
    .select({ fileId: omrJobs.fileId })
    .from(omrJobs)
    .where(and(inArray(omrJobs.fileId, fileIds), eq(omrJobs.status, "done")))
  return new Set(rows.map((r) => r.fileId))
}

/** Of `fileIds`, the pages with a job, and where it is. A page with none was never queued. */
export async function jobStatuses(fileIds: string[]): Promise<Map<string, OmrJobStatus>> {
  if (fileIds.length === 0) return new Map()
  const rows = await db
    .select({ fileId: omrJobs.fileId, status: omrJobs.status })
    .from(omrJobs)
    .where(inArray(omrJobs.fileId, fileIds))
  return new Map(rows.map((r) => [r.fileId, r.status]))
}

/** Pages waiting in the whole queue, in any batch of any org. */
export async function waitingInQueue(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(omrJobs).where(waiting)
  return row?.n ?? 0
}

/** Mark a batch's pages as judged, so the sweep does not judge them again. */
export async function markScored(batchId: string): Promise<void> {
  await db
    .update(omrJobs)
    .set({ scoredAt: new Date() })
    .where(and(eq(omrJobs.batchId, batchId), isNull(omrJobs.scoredAt)))
}

/**
 * Batches whose pages are all read (or failed) but not judged yet, for
 * longer than `olderThanMs`: the pass died between the last answer and the
 * verdict. The sweep finishes them.
 */
export async function unscoredBatches(olderThanMs: number, now: Date = new Date()): Promise<string[]> {
  const before = new Date(now.getTime() - olderThanMs)
  const rows = await db
    .select({ batchId: omrJobs.batchId })
    .from(omrJobs)
    .groupBy(omrJobs.batchId)
    .having(
      sql`bool_and(${omrJobs.status} in ('done', 'failed')) and bool_or(${omrJobs.scoredAt} is null) and max(coalesce(${omrJobs.claimedAt}, ${omrJobs.createdAt})) < ${before}`,
    )
  return rows.map((r) => r.batchId)
}
