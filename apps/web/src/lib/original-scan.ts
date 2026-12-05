/**
 * The page exactly as it came in, kept for a week so someone can compare it
 * with what cleanup made of it (docs/spec.md, *Original scans*).
 *
 * The worker replaces a page's `raw` blob with the cleaned page, so without this
 * nothing shows what really came in. Every ingestion channel keeps it: browser,
 * SFTP and email pages all pass through here.
 *
 * Each row has its own blob, also the slices of a split page (they all show the
 * whole page). `files.original_expires_at` says whether there is one. Reading
 * checks that date, so an original is gone on time even if a sweep is late.
 */
import { db } from "@/db/index"
import { files } from "@/db/schema"
import { logger } from "@/lib/log"
import { toBrowserImage } from "@notegruva/core/preview"
import { getDefaultStorageMode, getStorage } from "@/lib/storage"
import type { BlobStorage } from "@/lib/storage"
import { eq } from "drizzle-orm"

const log = logger("ingest")

const DAY_MS = 24 * 60 * 60 * 1000
export const ORIGINAL_KEEP_MS = 7 * DAY_MS

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Whether a row with this expiry still has an original to show. */
export function hasLiveOriginal(expiresAt: Date | null | undefined, now: Date = new Date()): boolean {
  return expiresAt != null && expiresAt > now
}

/** Upload one row's original and start its clock. */
async function storeOriginal(fileId: string, image: Buffer, storage: BlobStorage): Promise<void> {
  await storage.upload(fileId, "original", image)
  await db
    .update(files)
    .set({ originalExpiresAt: new Date(Date.now() + ORIGINAL_KEEP_MS) })
    .where(eq(files.id, fileId))
}

/**
 * Keep the claimed page as it came in. Returns the bytes it stored, so the
 * page's extra voice slices can store the same ones, or null when it stored none.
 *
 * A row that already has an original keeps it: a page claimed again after a
 * crash may read a `raw` blob that is already the cleaned page. Never throws,
 * since a page must not fail over a debugging aid.
 */
export async function keepOriginalIfDue(
  fileId: string,
  page: Buffer,
  storage: BlobStorage,
): Promise<Buffer | null> {
  try {
    const row = await db.query.files.findFirst({
      where: eq(files.id, fileId),
      columns: { originalExpiresAt: true },
    })
    if (!row || row.originalExpiresAt) return null
    const image = await toBrowserImage(page)
    await storeOriginal(fileId, image, storage)
    return image
  } catch (err) {
    log.warn("could not keep the original scan", { fileId, error: errorText(err) })
    return null
  }
}

/** The same for an extra voice slice of a page that was kept. Never throws. */
export async function keepSliceOriginal(sliceId: string, image: Buffer, storage: BlobStorage): Promise<void> {
  await storeOriginal(sliceId, image, storage).catch((err: unknown) => {
    log.warn("could not keep the original scan", { fileId: sliceId, error: errorText(err) })
  })
}

const SWEEP_EVERY_MS = 60 * 60 * 1000
let lastSweepAt = 0

/**
 * Delete originals past their time. Runs on the gateway's tick, which also comes
 * while the app is otherwise idle, but lists the whole category, so at most once
 * an hour per machine. A failure waits for the next one.
 */
export async function sweepExpiredOriginals(
  now: Date = new Date(),
  storage: BlobStorage = getStorage(getDefaultStorageMode()),
): Promise<number> {
  if (now.getTime() - lastSweepAt < SWEEP_EVERY_MS) return 0
  lastSweepAt = now.getTime()
  try {
    const deleted = (await storage.deleteOlderThan?.("original", new Date(now.getTime() - ORIGINAL_KEEP_MS))) ?? 0
    if (deleted > 0) log.info("deleted expired original scans", { deleted })
    return deleted
  } catch (err) {
    log.warn("could not sweep original scans", { error: errorText(err) })
    return 0
  }
}
