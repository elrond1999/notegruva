/**
 * Re-runs a person starts on pages that were read before: "Kjør på nytt →
 * OCR + Analyse" (the set or one page) and "Kjør AI OCR" (one page).
 *
 * The web machine only marks the pages; the workers read them. Each page goes
 * back in the pull queue (`pending`, no claim) with `files.rerun_mode` saying
 * how to read it, and the caller kicks the queue (`kickProcessing`). The drain
 * that finishes the last page runs the ready-check, which starts Phase 2.
 * See docs/spec.md, *Fast requests on the web machine*.
 *
 * - `raw`: orient, clean and OCR from the raw scan, as a fresh upload of the
 *   page would (`processAndStore`), so a better orient or clean reaches pages
 *   read before it.
 * - `vision`: OCR only, on the stored cleaned image, with the vision model
 *   (`processExtractOnly` with `forceVision`).
 *
 * The mode stays on the row until the read is stored, so a page handed back
 * on a deploy or taken over from a dead worker is read the same way.
 */
import { db } from "@/db/index"
import { files, stageRuns } from "@/db/schema"
import { and, eq, inArray, isNotNull } from "drizzle-orm"

export type RerunMode = "raw" | "vision"

/**
 * Put the given pages of a set back in the queue to be read again with
 * `mode`. Only pages that have the image the mode reads from are queued (a raw
 * scan for `raw`, a cleaned image for `vision`), and only finished ones
 * (`done` or `failed`): a page queued or in work now is left to that read, or
 * it would be handed to a second worker while the first is on it. A re-run started by hand
 * starts the crash count over (MAX_PAGE_CRASHES). Returns the ids queued; the
 * caller kicks the queue.
 */
export async function queuePagesForRerun(
  noteSetId: string,
  fileIds: string[],
  mode: RerunMode,
): Promise<string[]> {
  if (fileIds.length === 0) return []
  const queued = await db
    .update(files)
    .set({
      status: "pending",
      claimedAt: null,
      staleClaims: 0,
      errorMessage: null,
      rerunMode: mode,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        inArray(files.id, fileIds),
        inArray(files.status, ["done", "failed"]),
        mode === "raw" ? isNotNull(files.rawBlobUrl) : isNotNull(files.cleanedBlobUrl),
      ),
    )
    .returning({ id: files.id })
  const ids = queued.map((f) => f.id)
  if (ids.length === 0) return ids

  // The stages the worker will run show as waiting. A `vision` read runs
  // only extract; orient and clean keep their results.
  await db
    .update(stageRuns)
    .set({ status: "pending", error: null, updatedAt: new Date() })
    .where(
      and(
        inArray(stageRuns.fileId, ids),
        ...(mode === "vision" ? [eq(stageRuns.stage, "extract")] : []),
      ),
    )
  return ids
}
