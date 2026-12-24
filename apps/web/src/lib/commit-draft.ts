/**
 * Store what an analysis found (docs/spec/processing-pipeline.md, *Re-run
 * entry points*). Everything a reader sees of the set changes here, in one
 * short transaction, so the set is never without a result while it is
 * analyzed again. The run works on a `SetDraft` until then.
 */
import { and, eq, sql } from "drizzle-orm"
import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import type { Tx } from "@/lib/move-once"
import { DRAFT_COLUMNS, type DraftPage, type SetDraft } from "@/lib/set-draft"
import { mergeDraft } from "@/lib/set-draft-merge"

/**
 * - `written`: the set has its new result.
 * - `superseded`: the run was stopped or replaced by another one meanwhile (a
 *   page move, "Avbryt", "Analyser på nytt"). Nothing was written.
 * - `pages-changed`: pages came or went since the run began. Nothing was
 *   written, and the set has to be analyzed again.
 */
export type CommitOutcome = "written" | "superseded" | "pages-changed"

/** Tries and pause while somebody else holds one of the rows (6 s in all). */
const LOCK_TRIES = 60
const LOCK_PAUSE_MS = 100

/** Postgres `lock_not_available`. Drizzle wraps the driver's error. */
function isLocked(err: unknown): boolean {
  for (let at: unknown = err; at instanceof Error; at = at.cause) {
    if ("code" in at && at.code === "55P03") return true
  }
  return false
}

/**
 * Write the draft. `runId` is the stage run this analysis reports to: when it
 * is gone or failed, the run was stopped. `finish` writes what belongs to the
 * set itself, from the pages as they are stored and the set's locked row.
 */
export async function commitDraft(
  draft: SetDraft,
  runId: string,
  finish: (tx: Tx, pages: DraftPage[], set: typeof noteSets.$inferSelect) => Promise<void>,
): Promise<CommitOutcome> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction((tx) => write(tx, draft, runId, finish))
    } catch (err) {
      if (!isLocked(err) || attempt >= LOCK_TRIES) throw err
      await new Promise((resolve) => setTimeout(resolve, LOCK_PAUSE_MS))
    }
  }
}

async function write(
  tx: Tx,
  draft: SetDraft,
  runId: string,
  finish: (tx: Tx, pages: DraftPage[], set: typeof noteSets.$inferSelect) => Promise<void>,
): Promise<CommitOutcome> {
  // Never waits for a row while it holds others: an action that writes the
  // same rows in another order would wait for this one, and Postgres would
  // break the tie by failing either. It gives up and tries again instead.
  const now = await tx
    .select(DRAFT_COLUMNS)
    .from(files)
    .where(eq(files.noteSetId, draft.noteSetId))
    .for("update", { noWait: true })
  const [set] = await tx
    .select()
    .from(noteSets)
    .where(and(eq(noteSets.id, draft.noteSetId), eq(noteSets.orgId, draft.orgId)))
    .for("update", { noWait: true })
  const [run] = await tx.select({ status: stageRuns.status }).from(stageRuns).where(eq(stageRuns.id, runId))
  if (!set || set.abortRequested !== null || !run || run.status === "failed") return "superseded"

  const pages = mergeDraft(draft, now)
  if (!pages) return "pages-changed"
  await storePages(tx, now, pages)
  await finish(tx, pages, set)
  return "written"
}

/** The columns an analysis may change on a page. */
const OWNED = [
  "sortOrder",
  "cleanAnalysis",
  "duplicateOfId",
  "handedOverToId",
  "ignoredAt",
  "ignoredSource",
  "pageCategory",
  "pageCategorySource",
  "voiceUnassignedAt",
  "assignedInstrument",
  "assignedInstrumentSource",
  "pageApprovedAt",
] as const satisfies readonly (keyof DraftPage)[]

/**
 * Write the pages that differ from what is stored, in one statement.
 *
 * `updated_at` is left alone: the image routes use it as the version of the
 * page's image, so a page whose voice changed would load its image again in
 * an open lightbox (a verdict leaves it alone too, lib/page-review.ts).
 */
async function storePages(tx: Tx, stored: readonly DraftPage[], pages: readonly DraftPage[]): Promise<void> {
  const before = new Map(stored.map((page) => [page.id, page]))
  const rows = pages.flatMap((page) => {
    const was = before.get(page.id)
    if (!was || OWNED.every((key) => JSON.stringify(was[key]) === JSON.stringify(page[key]))) return []
    return [
      {
        id: page.id,
        sort_order: page.sortOrder,
        clean_analysis: page.cleanAnalysis,
        duplicate_of_id: page.duplicateOfId,
        handed_over_to_id: page.handedOverToId,
        ignored_at: page.ignoredAt,
        ignored_source: page.ignoredSource,
        page_category: page.pageCategory,
        page_category_source: page.pageCategorySource,
        voice_unassigned_at: page.voiceUnassignedAt,
        assigned_instrument: page.assignedInstrument,
        assigned_instrument_source: page.assignedInstrumentSource,
        approved: page.pageApprovedAt !== null,
      },
    ]
  })
  if (rows.length === 0) return
  await tx.execute(sql`
    UPDATE "files" f SET
      "sort_order" = v."sort_order",
      "clean_analysis" = v."clean_analysis",
      "duplicate_of_id" = v."duplicate_of_id",
      "handed_over_to_id" = v."handed_over_to_id",
      "ignored_at" = v."ignored_at",
      "ignored_source" = v."ignored_source",
      "page_category" = v."page_category",
      "page_category_source" = v."page_category_source",
      "voice_unassigned_at" = v."voice_unassigned_at",
      "assigned_instrument" = v."assigned_instrument",
      "assigned_instrument_source" = v."assigned_instrument_source",
      "page_approved_at" = CASE WHEN v."approved" THEN f."page_approved_at" END,
      "page_approved_by" = CASE WHEN v."approved" THEN f."page_approved_by" END
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(
      "id" text,
      "sort_order" integer,
      "clean_analysis" jsonb,
      "duplicate_of_id" text,
      "handed_over_to_id" text,
      "ignored_at" timestamptz,
      "ignored_source" "assignment_source",
      "page_category" "page_category",
      "page_category_source" "assignment_source",
      "voice_unassigned_at" timestamptz,
      "assigned_instrument" jsonb,
      "assigned_instrument_source" "assignment_source",
      "approved" boolean
    )
    WHERE f."id" = v."id"`)
}
