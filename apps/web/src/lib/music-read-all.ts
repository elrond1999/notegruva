/**
 * Reading the music of pages no music pass asked for: every page of an org
 * that has no row in `omr_jobs` (`pnpm ops music-read-all`). The reading alone,
 * so the pages can be compared with each other afterwards. No page is judged,
 * placed or suggested because of it.
 *
 * That holds because the jobs carry a batch id no batch has
 * (`READ_ALL_BATCH`): when the last of them is answered for, or given up, the
 * app runs `finishMusicPass` with that id, `loadMusicPass` answers "no such
 * batch", and the jobs are only marked as scored.
 *
 * The queue is kept short on purpose. The service takes the oldest page first,
 * so a new upload's pages wait behind everything queued here, and a page that
 * has waited two hours is given up (`OMR_WAIT_MAX_MS`). The command is run
 * again and again, and each run fills the queue up to a level.
 */
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm"
import { db } from "@/db/index"
import { files, noteSets, omrJobs } from "@/db/schema"
import { queueOmrJobs } from "@/lib/omr-jobs"

/** Not the id of any batch: `createId` never makes a `:`. */
export const READ_ALL_BATCH = "read-all:no-batch"

/** The most pages that may wait at once: at 15 s a page, 300 pages are read in
 *  75 minutes, well inside the two hours a page may wait. */
export const READ_ALL_MAX_WAITING = 300

export interface UnreadPages {
  /** Ids in reading order: shown pages, then copies, then pages a person ignored. */
  ids: string[]
  shown: number
  copies: number
  ignored: number
}

/**
 * The org's finished pages with no reading job. A page the pipeline ignored by
 * itself is blank and is left out. A page with no staff width stays in: our
 * detector misses some staves the reader finds.
 */
export async function unreadPages(orgId: string): Promise<UnreadPages> {
  const rank = sql<number>`case when ${files.ignoredAt} is not null then 2 when ${files.duplicateOfId} is not null then 1 else 0 end`
  const rows = await db
    .select({ id: files.id, rank })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .leftJoin(omrJobs, eq(omrJobs.fileId, files.id))
    .where(
      and(
        eq(noteSets.orgId, orgId),
        eq(files.status, "done"),
        isNotNull(files.cleanedBlobUrl),
        isNull(omrJobs.fileId),
        or(isNull(files.ignoredAt), sql`${files.ignoredSource} is distinct from 'auto'`),
      ),
    )
    .orderBy(rank, files.noteSetId, files.sortOrder, files.id)
  const of = (n: number) => rows.filter((r) => Number(r.rank) === n).length
  return { ids: rows.map((r) => r.id), shown: of(0), copies: of(1), ignored: of(2) }
}

/** Pages waiting in the whole queue, in any batch of any org. */
export async function waitingInQueue(): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(omrJobs)
    .where(or(eq(omrJobs.status, "pending"), eq(omrJobs.status, "claimed")))
  return row?.n ?? 0
}

/** Queue pages for reading alone. Returns how many were added. */
export async function queueForReading(ids: string[]): Promise<number> {
  return (await queueOmrJobs(READ_ALL_BATCH, ids)).length
}
