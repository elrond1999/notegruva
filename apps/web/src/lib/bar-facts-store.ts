/**
 * Where a page's bar facts live: one JSON blob per page, category `bars`,
 * keyed by file id (docs/spec, *Matching by music*).
 *
 * Bar facts are a reduced copy of the notes on a licensed page. They are
 * treated like the page image: stored as a blob, never in the database,
 * never served to a browser and never logged. Code that reads them prints
 * scores and counts only.
 */
import { db } from "@/db/index"
import { files, noteSets, omrJobs } from "@/db/schema"
import { detectModeFromUrl, getStorage } from "@/lib/storage"
import type { BlobStorage } from "@/lib/storage"
import { parseBarFacts, type PageBarFacts } from "@notegruva/core/music"
import { and, eq, inArray } from "drizzle-orm"

/** The storage a page's blobs are in, or null when the page is gone. */
export async function storageOfFile(fileId: string): Promise<BlobStorage | null> {
  const [row] = await db
    .select({ cleaned: files.cleanedBlobUrl, raw: files.rawBlobUrl, mode: noteSets.storageMode })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(eq(files.id, fileId))
  if (row === undefined) return null
  const url = row.cleaned ?? row.raw
  return getStorage(url ? detectModeFromUrl(url) : row.mode)
}

export async function storeBarFacts(fileId: string, facts: PageBarFacts, storage: BlobStorage): Promise<void> {
  await storage.upload(fileId, "bars", Buffer.from(JSON.stringify(facts)))
}

/**
 * The stored bar facts of each page in `fileIds`. A page with none, or with
 * a blob that cannot be read, is left out: to the caller it was not read.
 */
export async function readBarFacts(fileIds: string[]): Promise<Map<string, PageBarFacts>> {
  const out = new Map<string, PageBarFacts>()
  if (fileIds.length === 0) return out
  const rows = await db
    .select({ id: files.id, cleaned: files.cleanedBlobUrl, raw: files.rawBlobUrl, mode: noteSets.storageMode })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .innerJoin(omrJobs, and(eq(omrJobs.fileId, files.id), eq(omrJobs.status, "done")))
    .where(inArray(files.id, fileIds))
  await Promise.all(
    rows.map(async (row) => {
      const url = row.cleaned ?? row.raw
      const storage = getStorage(url ? detectModeFromUrl(url) : row.mode)
      try {
        const facts = parseBarFacts(JSON.parse((await storage.read(row.id, "bars")).toString("utf8")))
        if (facts !== null) out.set(row.id, facts)
      } catch {
        // A missing or broken blob: the page counts as not read.
      }
    }),
  )
  return out
}

/** The blob URLs of the bar facts stored for these pages, to delete with the pages. */
export async function barFactsUrls(fileIds: string[], storage: BlobStorage): Promise<string[]> {
  if (fileIds.length === 0) return []
  const rows = await db
    .select({ fileId: omrJobs.fileId })
    .from(omrJobs)
    .where(and(inArray(omrJobs.fileId, fileIds), eq(omrJobs.status, "done")))
  return rows.map((r) => storage.getUrl(r.fileId, "bars"))
}
