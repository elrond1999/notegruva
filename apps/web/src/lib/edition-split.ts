/**
 * Two editions of one song in one note set (docs/spec/batch-ingestion.md, *Two
 * editions of one song*; docs/use-cases.md, UC-6b): the edition with numbered
 * parts gets a set of its own, by itself, right after the analysis that found
 * it (`detectEditions` in core, `split_suggestion` with an `edition` per piece).
 *
 * Nothing moves by itself in a set a person has worked on: the banner offers
 * the split there. "Slå sammen igjen" is an ordinary merge, and a merge of two
 * editions keeps the set from being split again (lib/note-set-merge.ts).
 */
import { and, eq, isNotNull, or, sql } from "drizzle-orm"
import { db } from "@/db/index"
import { files, ingestBatches, manualActions, noteSets } from "@/db/schema"
import { parseOutcome } from "@/lib/ingest-grouping"
import { logger } from "@/lib/log"
import { pipelineLog } from "@/lib/pipeline-log"
import { parseSplitSuggestion } from "@/lib/split-suggestion"

const log = logger("pipeline")

/**
 * Whether a person has done something to the set that a split by itself would
 * go over the head of: a verdict, a voice or a page type on one of its pages, a
 * voice renamed or merged, an upload, or pages put into this set by hand.
 */
async function isWorkedOn(orgId: string, set: typeof noteSets.$inferSelect): Promise<boolean> {
  if (set.externalId || set.externalIngestedAt || set.externalIngestStatus !== "idle") return true
  if (set.voiceNames !== null || set.mergedVoices !== null) return true
  const [page] = await db
    .select({ id: files.id })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, set.id),
        or(
          isNotNull(files.pageApprovedAt),
          isNotNull(files.rescanRequestedAt),
          isNotNull(files.versionPickedAt),
          eq(files.ignoredSource, "manual"),
          eq(files.pageCategorySource, "manual"),
          eq(files.assignedInstrumentSource, "manual"),
        ),
      ),
    )
    .limit(1)
  if (page) return true
  // The set the pages went to: in `after` for a merge, a move and a gather, and
  // the row's own set for pages placed from the staging area. "Sorter på nytt"
  // places by the rules of grouping, so that is no decision of a person.
  const [placed] = await db
    .select({ id: manualActions.id })
    .from(manualActions)
    .where(
      and(
        eq(manualActions.orgId, orgId),
        sql`(${manualActions.after}->>'targetId' = ${set.id}
          or (${manualActions.action} = 'pages.place' and ${manualActions.noteSetId} = ${set.id}
              and ${manualActions.after}->>'from' is distinct from 'resort'))`,
      ),
    )
    .limit(1)
  return placed !== undefined
}

/**
 * Move the numbered edition the analysis found out of `noteSetId`. Returns its
 * new set, or null when there is nothing to move, or when it is only offered
 * (someone has worked on the set, or the org has no room for another one).
 * Never throws: the set has its result, and the banner stays.
 */
export async function splitOffFlexEdition(noteSetId: string, orgId: string): Promise<string | null> {
  try {
    const set = await db.query.noteSets.findFirst({ where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)) })
    const flex = parseSplitSuggestion(set?.splitSuggestion)?.pieces.find((piece) => piece.edition === "flex")
    if (!set || !flex || set.pipelineStatus !== "done" || set.splitSuggestionDismissedAt) return null
    if (await isWorkedOn(orgId, set)) {
      pipelineLog("analyze", noteSetId, "two editions only suggested: someone has worked on the set")
      return null
    }
    // Loaded here, so a set with nothing to move never needs it: the plan check
    // brings in the auth layer, and note-set-split imports the ready-check.
    const { splitPages } = await import("@/lib/note-set-split")
    const [{ targetId, moved }] = await splitPages(orgId, noteSetId, [flex])
    await listInBatch(noteSetId, targetId)
    pipelineLog("analyze", noteSetId, "numbered edition moved to a set of its own", { targetId, moved })
    return targetId
  } catch (error) {
    log.warn("numbered edition not moved, only suggested", {
      noteSetId,
      error: error instanceof Error ? error.message : "unknown",
    })
    return null
  }
}

/** The email about a batch waits for the new set too, and names it. */
async function listInBatch(sourceId: string, newSetId: string): Promise<void> {
  const batches = await db
    .select({ id: ingestBatches.id, outcome: ingestBatches.outcome })
    .from(ingestBatches)
    .where(sql`${ingestBatches.outcome} @> ${JSON.stringify([{ noteSetId: sourceId }])}::jsonb`)
  for (const batch of batches) {
    const outcome = [...parseOutcome(batch.outcome), { noteSetId: newSetId, kind: "new" as const }]
    await db.update(ingestBatches).set({ outcome }).where(eq(ingestBatches.id, batch.id))
  }
}
