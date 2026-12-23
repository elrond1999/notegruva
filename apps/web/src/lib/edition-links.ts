/**
 * Reading which note sets are editions of one song (lib/editions.ts,
 * lib/edition-split.ts). Apart from the split, so that sorting a batch does not
 * load what the split needs.
 */
import { and, eq, or, sql } from "drizzle-orm"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import type { LinkedEdition } from "@/lib/editions"

/** The editions a set was split from, or that were split from it. */
export async function loadEditions(
  orgId: string,
  set: { id: string; editionOfNoteSetId: string | null },
): Promise<LinkedEdition[]> {
  const rows = await db
    .select({ id: noteSets.id, title: noteSets.title, pipelineStatus: noteSets.pipelineStatus })
    .from(noteSets)
    .where(
      and(
        eq(noteSets.orgId, orgId),
        or(
          eq(noteSets.editionOfNoteSetId, set.id),
          set.editionOfNoteSetId ? eq(noteSets.id, set.editionOfNoteSetId) : undefined,
        ),
      ),
    )
    .orderBy(noteSets.createdAt)
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    relation: row.id === set.editionOfNoteSetId ? "from" : "to",
    settled: row.pipelineStatus === "done" || row.pipelineStatus === "failed",
  }))
}

/** Whether a set's parts are numbered, for a set split from another one. The set
 *  it was split from keeps the ordinary parts, so for every other set this is
 *  false. Names written out: Drizzle leaves the table off in a select. */
export const hasNumberedParts = sql<boolean>`("note_sets"."edition_of_note_set_id" is not null and exists (
  select 1 from "files" f where f."note_set_id" = "note_sets"."id"
    and f."duplicate_of_id" is null and f."assigned_instrument" ? 'part'))`
