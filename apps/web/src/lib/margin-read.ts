/**
 * Read the side margins of pages processed before their text was stored
 * (docs/spec, *Processing pipeline* → *Margin text*), for `pnpm ops
 * read-margins`. Only the margins are read, not the rest of the page.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { readPageMargins } from "@notegruva/core/pipeline/stages/extract-stage"
import { db } from "@/db/index"
import { files, stageRuns } from "@/db/schema"
import { detectModeFromUrl, getStorage } from "@/lib/storage"

export interface PageWithoutMargins {
  id: string
  cleanedUrl: string
}

/** The pages in use whose result has no margin text, newest first. */
export async function pagesWithoutMargins(): Promise<PageWithoutMargins[]> {
  const rows = await db
    .select({ id: files.id, cleanedUrl: files.cleanedBlobUrl })
    .from(files)
    .innerJoin(
      stageRuns,
      and(eq(stageRuns.fileId, files.id), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")),
    )
    .where(
      and(isNull(files.ignoredAt), isNull(files.duplicateOfId), sql`not (${stageRuns.result} ? 'marginLines')`),
    )
    .orderBy(desc(files.createdAt))
  return rows.flatMap(({ id, cleanedUrl }) => (cleanedUrl ? [{ id, cleanedUrl }] : []))
}

export interface MarginReadResult {
  read: number
  /** Pages with any text in a margin. */
  withText: number
  failed: number
}

/**
 * Read and store page by page, so a run that stops can be started again. A page
 * processed meanwhile keeps its own, newer result.
 */
export async function readAndStoreMargins(
  pages: readonly PageWithoutMargins[],
  onProgress: (done: number) => void = () => undefined,
): Promise<MarginReadResult> {
  const result: MarginReadResult = { read: 0, withText: 0, failed: 0 }
  for (const [i, page] of pages.entries()) {
    try {
      const image = await getStorage(detectModeFromUrl(page.cleanedUrl)).read(page.id, "cleaned")
      const margins = await readPageMargins(image)
      const stored = await db
        .update(stageRuns)
        // A new updatedAt, as for every new result: the kept parse of the
        // page (lib/staged-page-evidence.ts) is keyed by it, and the margin
        // lines feed its fingerprints.
        .set({ result: sql`${stageRuns.result} || ${JSON.stringify(margins)}::jsonb`, updatedAt: new Date() })
        .where(
          and(
            eq(stageRuns.fileId, page.id),
            eq(stageRuns.stage, "extract"),
            eq(stageRuns.status, "done"),
            sql`not (${stageRuns.result} ? 'marginLines')`,
          ),
        )
        .returning({ id: stageRuns.id })
      if (stored.length > 0) {
        result.read++
        if (margins.marginLines.length > 0) result.withText++
      }
    } catch {
      result.failed++
    }
    onProgress(i + 1)
  }
  return result
}
