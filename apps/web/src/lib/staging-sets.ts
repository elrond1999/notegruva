/**
 * Staging sets that are not note sets (yet): every batch lands its files in
 * one, and it stays a holder of pages rather than a set while the batch is
 * arriving or being sorted, and afterwards while it still holds pages
 * grouping could not place (docs/spec.md, *Batch ingestion* → *Unsorted
 * pages*). Such a set is never analyzed, listed, matched or offered as a
 * destination; it shows up only through its batch in the files view.
 */
import { db } from "@/db/index"
import { ingestBatches } from "@/db/schema"
import { and, eq, gt, ne, or } from "drizzle-orm"

/** Subquery of the org's staging set ids that are not note sets. */
export function stagingSetsNotYetNoteSets(orgId: string) {
  return db
    .select({ id: ingestBatches.stagingNoteSetId })
    .from(ingestBatches)
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        or(ne(ingestBatches.status, "grouped"), gt(ingestBatches.unsortedPages, 0)),
      ),
    )
}
