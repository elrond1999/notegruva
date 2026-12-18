/**
 * Make the lightbox's display image for pages stored before it existed
 * (`pnpm ops backfill-display-images`; docs/spec/storage-and-database.md,
 * *Blob categories*). New pages get theirs from the worker and from image
 * edits; this only fills the gap.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm"
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import type { StorageMode } from "@/lib/storage"
import { generateDisplay } from "@notegruva/core/preview"

export interface PageWithoutDisplay {
  id: string
  storageMode: StorageMode
  updatedAt: Date | null
}

/** Pages with a cleaned image and no display image, oldest id first. */
export async function pagesWithoutDisplay(limit?: number): Promise<PageWithoutDisplay[]> {
  const query = db
    .select({ id: files.id, storageMode: noteSets.storageMode, updatedAt: files.updatedAt })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(and(isNull(files.displayBlobUrl), isNotNull(files.cleanedBlobUrl)))
    .orderBy(files.id)
  const rows = limit === undefined ? await query : await query.limit(limit)
  return rows.map((r) => ({ id: r.id, storageMode: r.storageMode ?? "remote", updatedAt: r.updatedAt }))
}

export type BackfillOutcome = "stored" | "changed" | "failed"

/**
 * Makes one page's display image from its cleaned image and records it, but
 * only if the page did not change meanwhile (`updated_at`): a page the worker
 * or an image edit touched has made its own display image, and the one made
 * here from the old cleaned image could have overwritten it. Such a page is
 * done once more from its new cleaned image, by the caller.
 */
export async function backfillDisplay(page: PageWithoutDisplay): Promise<{ outcome: BackfillOutcome; bytes: number }> {
  const storage = getStorage(page.storageMode)
  const cleaned = await storage.read(page.id, "cleaned")
  const display = await generateDisplay(cleaned)
  const url = await storage.upload(page.id, "display", display)
  const updated = await db
    .update(files)
    .set({ displayBlobUrl: url })
    .where(
      and(
        eq(files.id, page.id),
        page.updatedAt ? eq(files.updatedAt, page.updatedAt) : isNull(files.updatedAt),
      ),
    )
    .returning({ id: files.id })
  return { outcome: updated.length > 0 ? "stored" : "changed", bytes: display.length }
}

/**
 * Runs `backfillDisplay` over `pages`, `concurrency` at a time. A page that
 * changed while it was made is done again from its current row, once. Safe to
 * stop and run again: done pages have a display image and are not listed.
 */
export async function backfillDisplays(
  pages: PageWithoutDisplay[],
  opts: { concurrency: number; onProgress?: (done: number, of: number) => void },
): Promise<{ stored: number; failed: { id: string; reason: string }[]; bytes: number }> {
  const failed: { id: string; reason: string }[] = []
  let stored = 0
  let bytes = 0
  let done = 0
  let next = 0
  const one = async (page: PageWithoutDisplay) => {
    try {
      let result = await backfillDisplay(page)
      if (result.outcome === "changed") {
        const fresh = await db.query.files.findFirst({
          where: eq(files.id, page.id),
          columns: { updatedAt: true, cleanedBlobUrl: true },
        })
        if (fresh?.cleanedBlobUrl) result = await backfillDisplay({ ...page, updatedAt: fresh.updatedAt })
      }
      if (result.outcome === "stored") {
        stored++
        bytes += result.bytes
      } else {
        failed.push({ id: page.id, reason: "changed twice while it was made" })
      }
    } catch (err) {
      failed.push({ id: page.id, reason: err instanceof Error ? err.message : String(err) })
    }
    opts.onProgress?.(++done, pages.length)
  }
  const worker = async () => {
    while (next < pages.length) await one(pages[next++])
  }
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency) }, worker))
  return { stored, failed, bytes }
}
