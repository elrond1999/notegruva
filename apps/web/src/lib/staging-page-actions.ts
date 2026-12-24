/**
 * What a person can do to pages picked in the staging area (*Usorterte
 * sider*) besides placing them: the selection bar's "⋯" menu. Each works per
 * holder (the staging set the pages sit in, lib/staging-sets.ts), and only on
 * the org's unsorted pages: an id that is not one is skipped, so a stale page
 * cannot touch a page that was placed meanwhile.
 *
 * - "Kjør OCR på nytt": read the pages again from their raw scans (orient,
 *   clean, OCR), as on a note set (lib/rerun-pages.ts, mode `raw`).
 * - "Roter": the browser turns the images ("Rediger bilde", lib/image-edits.ts),
 *   then `readEditedStagingPages` has the workers read the turned images.
 * - "Ignorer" / "Ta med igjen": the page stays in its holder but waits for
 *   nothing: shown apart, never counted, suggested or sorted.
 * - "Trenger ny skann": the same mark as on a set's page (lib/rescan.ts).
 *
 * Unsorted pages have no set-level analysis to re-run: the staging area
 * parses their OCR on every load (lib/staged-page-evidence.ts), so its groups
 * and suggestions follow a new reading by themselves. The holder's ready-check
 * leaves it alone when the last page is read (lib/note-set-ready.ts), so a
 * re-read never sorts the pages or starts an analysis.
 */
import { db } from "@/db/index"
import { files, ingestBatches, stageRuns } from "@/db/schema"
import { kickProcessing } from "@/lib/ingest-kick"
import { queuePagesForRerun } from "@/lib/rerun-pages"
import { setRescanRequested } from "@/lib/rescan"
import { and, eq, gt, inArray, isNotNull } from "drizzle-orm"

/** The picked ids that are unsorted pages of the org, by holder. */
export async function unsortedPagesByHolder(orgId: string, fileIds: string[]): Promise<Map<string, string[]>> {
  const byHolder = new Map<string, string[]>()
  if (fileIds.length === 0) return byHolder
  const rows = await db
    .select({ id: files.id, holderId: files.noteSetId })
    .from(files)
    .innerJoin(ingestBatches, eq(ingestBatches.stagingNoteSetId, files.noteSetId))
    .where(
      and(
        inArray(files.id, fileIds),
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "grouped"),
        gt(ingestBatches.unsortedPages, 0),
      ),
    )
  for (const { id, holderId } of rows) byHolder.set(holderId, [...(byHolder.get(holderId) ?? []), id])
  return byHolder
}

/**
 * Queue the picked pages for a raw re-read. Pages already queued or in work
 * are skipped. Returns the queued ids per holder; the workers are kicked for
 * each.
 */
export async function rerunStagingOcr(orgId: string, fileIds: string[]): Promise<Map<string, string[]>> {
  const queued = new Map<string, string[]>()
  for (const [holderId, ids] of await unsortedPagesByHolder(orgId, fileIds)) {
    const ok = await queuePagesForRerun(holderId, ids)
    if (ok.length === 0) continue
    queued.set(holderId, ok)
    await kickProcessing(holderId, orgId)
  }
  return queued
}

/**
 * After "Roter": read the turned images. A set reads an edited page when its
 * analysis starts (`requeueEditedPages`), but a holder is never analysed, so
 * the pages are queued here, extract only, from the edited image (never from
 * the raw scan, which would undo the turn). The `image_edited_at` stamp stays
 * until the read is stored. Returns the queued ids per holder.
 */
export async function readEditedStagingPages(orgId: string, fileIds: string[]): Promise<Map<string, string[]>> {
  const queued = await queueEditedStagingPages(orgId, fileIds)
  for (const holderId of queued.keys()) await kickProcessing(holderId, orgId)
  return queued
}

/** The queueing alone, with no worker started: for an operator command on a
 *  laptop, which cannot reach the workers. The recovery sweep
 *  (lib/ingest-recovery.ts) starts one, within half an hour. */
export async function queueEditedStagingPages(orgId: string, fileIds: string[]): Promise<Map<string, string[]>> {
  const queued = new Map<string, string[]>()
  for (const [holderId, ids] of await unsortedPagesByHolder(orgId, fileIds)) {
    const rows = await db
      .update(files)
      .set({ status: "pending", claimedAt: null, staleClaims: 0, errorMessage: null, rerunMode: null, updatedAt: new Date() })
      .where(
        and(
          eq(files.noteSetId, holderId),
          inArray(files.id, ids),
          inArray(files.status, ["done", "failed"]),
          isNotNull(files.imageEditedAt),
          isNotNull(files.cleanedBlobUrl),
        ),
      )
      .returning({ id: files.id })
    const ok = rows.map((r) => r.id)
    if (ok.length === 0) continue
    await db
      .update(stageRuns)
      .set({ status: "pending", error: null, updatedAt: new Date() })
      .where(and(inArray(stageRuns.fileId, ok), eq(stageRuns.stage, "extract")))
    queued.set(holderId, ok)
  }
  return queued
}

/**
 * "Ignorer" (or "Ta med igjen" with `ignored` false). The page's duplicates
 * go with it, as they share its tile. Returns the changed ids per holder.
 */
export async function setStagingIgnored(
  orgId: string,
  fileIds: string[],
  ignored: boolean,
): Promise<Map<string, string[]>> {
  const changed = new Map<string, string[]>()
  for (const [holderId, ids] of await unsortedPagesByHolder(orgId, fileIds)) {
    const rows = await db
      .update(files)
      .set(
        ignored
          ? {
              ignoredAt: new Date(),
              ignoredSource: "manual",
              // One verdict per page (lib/page-verdict.ts).
              rescanRequestedAt: null,
              rescanRequestedBy: null,
              pageApprovedAt: null,
              pageApprovedBy: null,
              updatedAt: new Date(),
            }
          : { ignoredAt: null, ignoredSource: "manual", updatedAt: new Date() },
      )
      .where(and(eq(files.noteSetId, holderId), inArray(files.id, ids)))
      .returning({ id: files.id })
    await db
      .update(files)
      .set(
        ignored
          ? { ignoredAt: new Date(), ignoredSource: "manual", updatedAt: new Date() }
          : { ignoredAt: null, ignoredSource: "manual", updatedAt: new Date() },
      )
      .where(and(eq(files.noteSetId, holderId), inArray(files.duplicateOfId, ids)))
    if (rows.length > 0) changed.set(holderId, rows.map((r) => r.id))
  }
  return changed
}

/** "Trenger ny skann" on the picked pages (or clear it). Returns the changed
 *  count per holder. */
export async function setStagingRescan(
  orgId: string,
  fileIds: string[],
  requested: boolean,
  by: string | null,
): Promise<Map<string, number>> {
  const changed = new Map<string, number>()
  for (const [holderId, ids] of await unsortedPagesByHolder(orgId, fileIds)) {
    const n = await setRescanRequested({ noteSetId: holderId, fileIds: ids, requested, by })
    if (n > 0) changed.set(holderId, n)
  }
  return changed
}
