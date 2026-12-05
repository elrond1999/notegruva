/**
 * *Trenger ny skann* (docs/use-cases.md, *Workflow* → *Rescans*): a member
 * flags pages, one at a time or a whole voice at once, that should be scanned
 * again. The flag lives on the page (`files.rescan_requested_at`), so it moves
 * with the page and goes away when a new scan is preferred over it (the old
 * page becomes a duplicate, and duplicates and ignored pages never count). It
 * is a note for whoever stands at the scanner; approval and sync ignore it.
 */
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { and, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm"
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets"
import { STAGING_HREF } from "@/lib/staging-href"
import { groupRescanPages, type RescanSet } from "@/lib/rescan-list"

/**
 * Flag (or clear) the given pages of one set. Pages that are not in the set
 * are left alone, so a stale client cannot touch another set's pages.
 * Returns how many pages changed.
 */
export async function setRescanRequested(input: {
  noteSetId: string
  fileIds: readonly string[]
  requested: boolean
  by: string | null
}): Promise<number> {
  if (input.fileIds.length === 0) return 0
  const now = new Date()
  const changed = await db
    .update(files)
    .set(
      input.requested
        ? // One verdict per page (lib/page-verdict.ts): a rescan takes the
          // place of an approval.
          { rescanRequestedAt: now, rescanRequestedBy: input.by, pageApprovedAt: null, pageApprovedBy: null }
        : { rescanRequestedAt: null, rescanRequestedBy: null },
    )
    .where(
      and(
        eq(files.noteSetId, input.noteSetId),
        inArray(files.id, [...input.fileIds]),
        // Flagging keeps the first asker and time and skips duplicates (an
        // older version of a page is not what the set has); clearing
        // touches only flagged pages.
        ...(input.requested
          ? [isNull(files.rescanRequestedAt), isNull(files.duplicateOfId)]
          : [isNotNull(files.rescanRequestedAt)]),
      ),
    )
    .returning({ id: files.id })
  // The mark is on the page, so its older versions lose their approval too.
  if (input.requested) {
    await db
      .update(files)
      .set({ pageApprovedAt: null, pageApprovedBy: null })
      .where(
        and(
          eq(files.noteSetId, input.noteSetId),
          inArray(files.duplicateOfId, [...input.fileIds]),
          isNotNull(files.pageApprovedAt),
        ),
      )
  }
  return changed.length
}

/** The pages that count: a set's own, not duplicates, not ignored. */
function countingPages() {
  return and(isNull(files.duplicateOfId), isNull(files.ignoredAt))
}

/** The org's sets that have flagged pages, holders of unsorted pages included
 *  (a page can be marked in the staging area too). */
async function flaggedSetIds(orgId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: files.noteSetId })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(
      and(
        eq(noteSets.orgId, orgId),
        isNotNull(files.rescanRequestedAt),
        countingPages(),
      ),
    )
  return rows.map((r) => r.id)
}

/** Everything that waits for a rescan, grouped by set and voice: `/ny-skann`. */
export async function loadRescanList(orgId: string): Promise<RescanSet[]> {
  const setIds = await flaggedSetIds(orgId)
  if (setIds.length === 0) return []
  const rows = await db
    .select({
      id: files.id,
      noteSetId: files.noteSetId,
      noteSetTitle: noteSets.title,
      pageCategory: files.pageCategory,
      assignedInstrument: files.assignedInstrument,
      sortOrder: files.sortOrder,
      updatedAt: files.updatedAt,
      rescanRequestedAt: files.rescanRequestedAt,
      rescanRequestedBy: files.rescanRequestedBy,
    })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(and(eq(noteSets.orgId, orgId), inArray(files.noteSetId, setIds), countingPages()))
  const holders = await db
    .select({ id: noteSets.id })
    .from(noteSets)
    .where(and(inArray(noteSets.id, setIds), inArray(noteSets.id, stagingSetsNotYetNoteSets(orgId))))
  const holderIds = new Set(holders.map((h) => h.id))
  // A holder is no set: its card is named for the staging area and links there.
  return groupRescanPages(rows.map((r) => ({ ...r, updatedAt: r.updatedAt?.getTime() ?? null }))).map((set) =>
    holderIds.has(set.noteSetId)
      ? { ...set, title: `Usorterte sider${set.title ? ` · ${set.title}` : ""}`, href: STAGING_HREF }
      : set,
  )
}

/** How many flagged pages wait, across the org: the top bar's count. */
export async function countRescanPages(orgId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(
      and(
        eq(noteSets.orgId, orgId),
        isNotNull(files.rescanRequestedAt),
        countingPages(),
      ),
    )
  return row?.n ?? 0
}
