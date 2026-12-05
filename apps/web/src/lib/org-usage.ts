/**
 * Give back one counted set: a set grouping made only to ask where its pages
 * belong ("Trenger tilsyn"), which the director then moved into an existing
 * set. Since 2026-11-10 grouping never adds to an existing set by itself, so
 * without this every re-scan of a song would use up a note set.
 */
export async function refundNoteSetCreated(orgId: string): Promise<void> {
  await db
    .update(orgUsage)
    .set({ noteSetsCreated: sql`greatest(${orgUsage.noteSetsCreated} - 1, 0)`, updatedAt: new Date() })
    .where(eq(orgUsage.orgId, orgId))
}

/**
 * How many note sets an org has used, for the demo limit (lib/org-plan.ts).
 *
 * Kept apart from the plan lookup on purpose: batch grouping records every
 * set it creates, and the pipeline has no reason to load the WorkOS session
 * layer. Counted for every org, so the number is right from the moment an
 * org's plan changes.
 */
import { db } from "@/db/index"
import { ingestBatches, orgUsage } from "@/db/schema"
import { and, count, eq, ne, sql } from "drizzle-orm"

/** Count `n` new note sets for the org. A deleted set stays counted; only
 *  `refundNoteSetCreated` lowers it. */
export async function recordNoteSetsCreated(orgId: string, n = 1): Promise<void> {
  if (n <= 0) return
  await db
    .insert(orgUsage)
    .values({ orgId, noteSetsCreated: n })
    .onConflictDoUpdate({
      target: orgUsage.orgId,
      set: {
        noteSetsCreated: sql`${orgUsage.noteSetsCreated} + ${n}`,
        updatedAt: new Date(),
      },
    })
}

/**
 * Note sets made so far, plus one for each batch not yet sorted. An unsorted
 * batch becomes at least one set, so counting it stops a demo user from
 * starting several drops at once before the first one is sorted.
 */
export async function countNoteSetsUsed(orgId: string): Promise<number> {
  const [usage, [inFlight]] = await Promise.all([
    db.query.orgUsage.findFirst({
      where: eq(orgUsage.orgId, orgId),
      columns: { noteSetsCreated: true },
    }),
    db
      .select({ n: count() })
      .from(ingestBatches)
      .where(and(eq(ingestBatches.orgId, orgId), ne(ingestBatches.status, "grouped"))),
  ])
  return (usage?.noteSetsCreated ?? 0) + (inFlight?.n ?? 0)
}
