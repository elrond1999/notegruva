/**
 * The page review, counted in SQL for the list pages (docs/spec/note-set-status.md).
 *
 * A set's status needs to know whether any page still waits for a verdict, and
 * when a page was last approved, without loading every page. Each list query
 * already groups the set's `files` rows (joined on the set, ignored pages left
 * out), so these two aggregates go into that same select. A verdict then
 * writes one row and nothing else: nothing on the set has to be refreshed
 * (docs/spec/processing-pipeline.md, *Fast requests on the web machine*).
 *
 * Use them only in a select whose `files` rows are the set's pages, grouped by
 * the set.
 */
import { db } from "@/db/index"
import { files } from "@/db/schema"
import { and, count, inArray, isNull, sql } from "drizzle-orm"

/**
 * Pages with no verdict yet: not ignored, not an older version of a page, not
 * the cover or the overview, and neither approved nor marked for a new scan.
 * A page with no voice counts too: it waits for someone to place, approve or
 * ignore it.
 */
export const unreviewedPagesSql = sql<number>`(count(${files.id}) filter (where
  ${files.ignoredAt} is null
  and ${files.duplicateOfId} is null
  and coalesce(${files.pageCategory}::text, '') not in ('cover', 'overview')
  and ${files.pageApprovedAt} is null
  and ${files.rescanRequestedAt} is null))::int`

/** The newest page approval among the set's pages that are not ignored. */
export const latestApprovalSql = sql<Date | string | null>`max(${files.pageApprovedAt}) filter (where ${files.ignoredAt} is null)`

/**
 * The sets among `setIds` whose review is done: they have pages, and every
 * page that counts has a verdict (the *Klar til opplasting* condition). A
 * person has looked at every page of such a set, so the automatic page moves
 * (text gather, the music pass, a sort plan) leave it alone, as they left an
 * approved set alone before set approval was dropped.
 */
export async function reviewedSetIds(setIds: readonly string[]): Promise<Set<string>> {
  if (setIds.length === 0) return new Set()
  const rows = await db
    .select({ id: files.noteSetId, unreviewed: unreviewedPagesSql, pages: count(files.id) })
    .from(files)
    .where(and(inArray(files.noteSetId, [...setIds]), isNull(files.ignoredAt)))
    .groupBy(files.noteSetId)
  return new Set(rows.flatMap((r) => (r.id !== null && r.pages > 0 && r.unreviewed === 0 ? [r.id] : [])))
}
