/**
 * Image edits that wait for a re-analysis.
 *
 * "Rediger bilde" (rotate, crop) replaces a page's image and nothing more.
 * The save must be fast, so a member can turn page after page without being
 * stopped: it does not read the page again (OCR runs only on the workers,
 * never on the small web machine) and it does not re-analyse the set. Each
 * edited page is stamped `files.image_edited_at` instead. The set's page
 * shows how many pages wait and offers "Analyser på nytt"; approval and sync
 * are refused until then, since the text, voices and duplicates were worked
 * out from the old images.
 *
 * The stamp means: the stored reading of this page is older than its image.
 * When an analysis is about to start, `requeueEditedPages` puts the stamped
 * pages back in the worker queue. A worker reads the new image and then
 * clears the stamp (`imageEditAfterRead`), and the analysis starts when the
 * last page is done. A page edited while it was being read keeps its stamp,
 * and so does a page whose read was aborted, so neither edit is lost.
 * See docs/spec.md, *Image edits*.
 */
import { db, rowsOf } from "@/db/index"
import { files, stageRuns } from "@/db/schema"
import { and, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm"

/** How many of the set's pages were edited since they were last read. Ignored
 *  pages do not count: the analysis does not use them. */
export async function countPendingImageEdits(noteSetId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), isNotNull(files.imageEditedAt), isNull(files.ignoredAt)))
  return row?.n ?? 0
}

/**
 * An analysis is about to start: put every edited page back in the worker
 * queue, so its new image is read first. The page goes `pending` with only
 * its extract stage to run (the queue's pre-cleaned path). The stamp stays
 * until the read is stored. Returns how many pages were queued; the caller
 * kicks the queue and lets the drain start the analysis.
 */
export async function requeueEditedPages(noteSetId: string): Promise<number> {
  const queued = await db
    .update(files)
    // The edited image is read as it is: never again from the raw scan, which
    // would undo the edit (lib/rerun-pages.ts).
    .set({ status: "pending", claimedAt: null, staleClaims: 0, errorMessage: null, rerunMode: null, updatedAt: new Date() })
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        // Only a page that is `done`: one whose read failed stays failed (and
        // stamped) until a person retries it, or it would be queued again at
        // every ready-check, without end.
        eq(files.status, "done"),
        isNotNull(files.imageEditedAt),
        isNotNull(files.cleanedBlobUrl),
      ),
    )
    .returning({ id: files.id })
  if (queued.length === 0) return 0
  await db
    .update(stageRuns)
    .set({ status: "pending", error: null, updatedAt: new Date() })
    .where(
      and(
        inArray(
          stageRuns.fileId,
          queued.map((f) => f.id),
        ),
        eq(stageRuns.stage, "extract"),
      ),
    )
  return queued.length
}

/**
 * The stamp for an edit saved now. The database's clock, like `readStartTime`:
 * the edit is stamped on the web machine and the read starts on a worker, and
 * two machines' own clocks can not be compared.
 */
export const imageEditStamp = sql<Date>`now()`

/** The moment a read of a page's image starts, taken before the image is fetched. */
export async function readStartTime(): Promise<Date> {
  const rows = rowsOf<{ now: Date | string }>(await db.execute(sql`SELECT now() AS now`))
  return new Date(rows[0].now)
}

/** Was the page's image edited after a read of it began? The read then holds the old image. */
export async function editedSinceReadBegan(fileId: string, readStartedAt: Date): Promise<boolean> {
  const [row] = await db.select({ at: files.imageEditedAt }).from(files).where(eq(files.id, fileId))
  return row?.at != null && row.at >= readStartedAt
}

/**
 * The value `files.image_edited_at` takes when a read of the page's image is
 * stored: empty if the edit was made before the read began, unchanged if it
 * was saved during the read (that edit still waits). `readStartedAt` is taken
 * before the image is fetched.
 */
export function imageEditAfterRead(readStartedAt: Date): SQL<Date | null> {
  return sql<Date | null>`CASE WHEN ${files.imageEditedAt} < ${readStartedAt.toISOString()}::timestamptz THEN NULL ELSE ${files.imageEditedAt} END`
}
