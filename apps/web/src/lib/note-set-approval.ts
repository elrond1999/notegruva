/**
 * The human sign-off on a note set (docs/use-cases.md, *Workflow* → *5*).
 *
 * `approved_at` is stamped by "Godkjenn" on the set's page and is the
 * precondition for a sync. It is not cleared when the set changes: whether it
 * still stands is derived (lib/note-set-status.ts, `approvalIsCurrent`) from
 * the newest page in the set and the last time sorting added pages, so a set
 * that grows after the sign-off needs a new one without anyone having to
 * remember to reset a flag.
 */
import { db } from "@/db/index"
import { files } from "@/db/schema"
import { and, eq, isNull, sql } from "drizzle-orm"
import { approvalIsCurrent, toDate } from "@/lib/note-set-status"

/** `created_at` of the newest page that is not ignored, or null for an empty set. */
export async function latestPageAt(noteSetId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<Date | string | null>`max(${files.createdAt})` })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), isNull(files.ignoredAt)))
  return toDate(row?.at ?? null)
}

/** Whether the set's sign-off covers every page it has now. */
export async function isApprovalCurrent(set: {
  id: string
  approvedAt: Date | null
  pagesAddedAt: Date | null
}): Promise<boolean> {
  if (set.approvedAt === null) return false
  return approvalIsCurrent({
    approvedAt: set.approvedAt,
    pagesAddedAt: set.pagesAddedAt,
    latestPageAt: await latestPageAt(set.id),
  })
}
