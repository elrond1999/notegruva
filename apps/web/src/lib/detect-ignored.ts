import { db } from "@/db/index"
import { files } from "@/db/schema"
import { and, eq, sql } from "drizzle-orm"

interface PageIgnoreInput {
  isBlank: boolean
}

/**
 * Determine whether a page should be auto-ignored.
 *
 * We only auto-ignore pages the clean stage flagged as truly blank
 * (stdev-based detection on the cleaned image). Sparse OCR is not a
 * reliable signal — music pages without text labels still carry notation.
 */
export function shouldIgnorePage(input: PageIgnoreInput): boolean {
  return input.isBlank
}

/** Not a page a member ignored: the pipeline may clear what it set on the row.
 *  A page a member ignored keeps its voice, so it stays at its place. */
export const notIgnoredByHand = sql`NOT (${files.ignoredSource} IS NOT DISTINCT FROM 'manual' AND ${files.ignoredAt} IS NOT NULL)`

/**
 * Auto-detect and mark ignored pages for a note set.
 *
 * Sets `ignoredAt` for newly-qualifying pages and clears it for pages that
 * no longer qualify, so a rule change (or a re-clean that flips `isBlank`)
 * reflects on the next analyze. A member's own decision is left alone, either
 * way (`ignoredSource`). Returns the pages it ignored.
 */
export async function detectAndMarkIgnoredPages(noteSetId: string): Promise<Set<string>> {
  const fileRows = await db
    .select({
      id: files.id,
      cleanAnalysis: files.cleanAnalysis,
      ignoredAt: files.ignoredAt,
      ignoredSource: files.ignoredSource,
    })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), eq(files.status, "done")))

  const ignoredIds = new Set<string>()
  const now = new Date()

  for (const f of fileRows) {
    if (f.ignoredSource === "manual") continue
    const analysis = f.cleanAnalysis as { isBlank?: boolean } | null
    const ignore = shouldIgnorePage({ isBlank: analysis?.isBlank ?? false })

    if (ignore) {
      ignoredIds.add(f.id)
      if (!f.ignoredAt) {
        await db
          .update(files)
          .set({ ignoredAt: now, ignoredSource: "auto", updatedAt: now })
          .where(eq(files.id, f.id))
      }
    } else if (f.ignoredAt) {
      await db
        .update(files)
        .set({ ignoredAt: null, ignoredSource: null, updatedAt: now })
        .where(eq(files.id, f.id))
    }
  }

  return ignoredIds
}
