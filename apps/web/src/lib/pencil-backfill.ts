/**
 * Measure the pencil on pages stored before the worker did
 * (`pnpm ops backfill-pencil-marks`; docs/spec.md, *Dedupe*: **Copies with
 * pencil marks lose canonical**). A page that was not measured takes no part
 * in that rank, so until this runs an old written-on copy stays in use.
 */
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm"
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import type { StorageMode } from "@/lib/storage"
import { measurePencil } from "@notegruva/core/clean"

export interface UnmeasuredPage {
  id: string
  storageMode: StorageMode
}

/** Pages with a raw image and no pencil measure, oldest id first; only those
 *  of `noteSetIds` when given. */
export async function pagesWithoutPencil(opts: { limit?: number; noteSetIds?: string[] } = {}): Promise<UnmeasuredPage[]> {
  const query = db
    .select({ id: files.id, storageMode: noteSets.storageMode })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(
      and(
        isNull(files.pencilMarks),
        isNotNull(files.rawBlobUrl),
        opts.noteSetIds ? inArray(files.noteSetId, opts.noteSetIds) : undefined,
      ),
    )
    .orderBy(files.id)
  const rows = opts.limit === undefined ? await query : await query.limit(opts.limit)
  return rows.map((r) => ({ id: r.id, storageMode: r.storageMode ?? "remote" }))
}

/**
 * Measures one page from its raw image and stores the measure, unless the
 * worker stored one meanwhile (a page read again). Returns the measure.
 */
export async function backfillPencil(page: UnmeasuredPage): Promise<number> {
  const raw = await getStorage(page.storageMode).read(page.id, "raw")
  const pencil = await measurePencil(raw)
  await db
    .update(files)
    .set({ pencilMarks: pencil })
    .where(and(eq(files.id, page.id), isNull(files.pencilMarks)))
  return pencil
}

/**
 * Runs `backfillPencil` over `pages`, `concurrency` at a time. Safe to stop
 * and run again: a measured page is not listed again. Only the measure is
 * written: which copy a set shows changes when the set is next analyzed.
 */
export async function backfillPencils(
  pages: UnmeasuredPage[],
  opts: { concurrency: number; onProgress?: (done: number, of: number) => void },
): Promise<{ measured: number; withPencil: number; failed: { id: string; reason: string }[] }> {
  const failed: { id: string; reason: string }[] = []
  let measured = 0
  let withPencil = 0
  let done = 0
  let next = 0
  const one = async (page: UnmeasuredPage) => {
    try {
      const pencil = await backfillPencil(page)
      measured++
      if (pencil > 0) withPencil++
    } catch (err) {
      failed.push({ id: page.id, reason: err instanceof Error ? err.message : String(err) })
    }
    opts.onProgress?.(++done, pages.length)
  }
  const worker = async () => {
    while (next < pages.length) await one(pages[next++])
  }
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency) }, worker))
  return { measured, withPencil, failed }
}
