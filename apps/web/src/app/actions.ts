"use server"

import { db } from "@/db/index"
import { noteSets, files, stageRuns } from "@/db/schema"
import { createId } from "@/lib/ids"
import { and, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { withAuth } from "@workos-inc/authkit-nextjs"
import { getOrgId } from "@/lib/auth"
import { assertCanCreateNoteSet } from "@/lib/org-plan"
import { recordNoteSetsCreated } from "@/lib/org-usage"
import { assertNotSyncLocked, requireEditableNoteSet } from "@/lib/note-set-access"
import { SYNC_LOCKED_STATUSES } from "@/lib/sync-lock"
import { getStorage, getDefaultStorageMode } from "@/lib/storage"
import { barFactsUrls } from "@/lib/bar-facts-store"
import { closeBatch, openBatch } from "@/lib/ingest-batch"
import { mergeNoteSetInto } from "@/lib/note-set-merge"
import { countPages, pickMergeTarget } from "@/lib/note-set-duplicates"
import { observe, recordManualAction } from "@/lib/manual-actions"

export async function createNoteSet() {
  const id = createId()
  const orgId = await getOrgId()
  await assertCanCreateNoteSet(orgId)
  await db.insert(noteSets).values({ id, orgId, storageMode: getDefaultStorageMode() })
  await recordNoteSetsCreated(orgId)
  redirect(`/notesett/${id}`)
}

/** Like createNoteSet but returns the ID instead of redirecting. */
export async function createNoteSetForDrop(): Promise<string> {
  const id = createId()
  const orgId = await getOrgId()
  await assertCanCreateNoteSet(orgId)
  await db.insert(noteSets).values({ id, orgId, storageMode: getDefaultStorageMode() })
  await recordNoteSetsCreated(orgId)
  revalidatePath("/notesett")
  return id
}

export async function deleteNoteSet(id: string) {
  const orgId = await requireEditableNoteSet(id)
  const seen = await observe(id)
  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, id), eq(noteSets.orgId, orgId)),
    columns: { storageMode: true },
  })
  const storage = getStorage(noteSet?.storageMode ?? "remote")

  // Delete files first (FK constraint)
  const fileRows = await db
    .select({
      rawBlobUrl: files.rawBlobUrl,
      cleanedBlobUrl: files.cleanedBlobUrl,
      previewBlobUrl: files.previewBlobUrl,
      displayBlobUrl: files.displayBlobUrl,
      sourceId: files.sourceId,
      id: files.id,
      originalExpiresAt: files.originalExpiresAt,
    })
    .from(files)
    .where(eq(files.noteSetId, id))

  // Delete blob files. Many page rows can share one source PDF, so dedupe the
  // source ids before resolving their (single) blob URL. Batch grouping can
  // split one PDF's pages across several sets, so a source still used by a
  // page in another set must survive.
  const sourceIds = [
    ...new Set(fileRows.map((f) => f.sourceId).filter((s): s is string => s != null)),
  ]
  const stillUsed =
    sourceIds.length > 0
      ? new Set(
          (
            await db
              .select({ sourceId: files.sourceId })
              .from(files)
              .where(and(inArray(files.sourceId, sourceIds), ne(files.noteSetId, id)))
          ).map((r) => r.sourceId),
        )
      : new Set<string | null>()
  const sourceUrls = sourceIds
    .filter((sourceId) => !stillUsed.has(sourceId))
    .map((sourceId) => storage.getUrl(sourceId, "source"))
  const urls = [
    ...fileRows.flatMap((f) =>
      [
        f.rawBlobUrl,
        f.cleanedBlobUrl,
        f.previewBlobUrl,
        f.displayBlobUrl,
        f.originalExpiresAt ? storage.getUrl(f.id, "original") : null,
      ].filter((u): u is string => u != null),
    ),
    ...sourceUrls,
    // What the OMR service read from the pages goes with them.
    ...(await barFactsUrls(
      fileRows.map((f) => f.id),
      storage,
    )),
  ]
  if (urls.length > 0) {
    await storage.deleteByUrls(urls)
  }

  // Delete in FK-safe order: stageRuns → files → noteSet
  await db.delete(stageRuns).where(eq(stageRuns.noteSetId, id))
  await db.delete(files).where(eq(files.noteSetId, id))
  await db.delete(noteSets).where(and(eq(noteSets.id, id), eq(noteSets.orgId, orgId)))
  await recordManualAction({ action: "set.delete", orgId, noteSetId: id, seen })
  revalidatePath("/notesett")
}

/**
 * Start a drop on the home page: an upload batch whose staging set the
 * browser then uploads into. Once every file has landed, the pages are
 * sorted into note sets (docs/spec.md, *Batch ingestion*).
 */
export async function openUploadBatch(): Promise<{ batchId: string; noteSetId: string }> {
  const orgId = await getOrgId()
  await assertCanCreateNoteSet(orgId)
  const batch = await openBatch(orgId, "upload")
  revalidatePath("/notesett")
  return { batchId: batch.id, noteSetId: batch.stagingNoteSetId }
}

/**
 * "Sorter nå" on a batch that is still open: close it without waiting for
 * the quiet time, so whatever has landed is sorted into note sets at once.
 * A no-op if the batch already closed.
 */
export async function closeBatchNow(batchId: string): Promise<void> {
  const orgId = await getOrgId()
  await closeBatch(batchId, orgId)
  revalidatePath("/notesett")
  revalidatePath("/filer")
}

/** "Behold som nytt notesett": the director confirms a set grouping was
 *  unsure about is a note set of its own. The duplicate check is stamped as
 *  done, so a later re-analysis under the same title does not ask again (a
 *  set in review at grouping never ran it; `run-analyze.ts` clears the stamp
 *  when the title changes). */
export async function keepAsNewNoteSet(id: string): Promise<void> {
  const orgId = await requireEditableNoteSet(id)
  const seen = await observe(id)
  await db
    .update(noteSets)
    .set({
      reviewReason: null,
      reviewCandidates: null,
      duplicateCheckedAt: sql`coalesce(${noteSets.duplicateCheckedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(and(eq(noteSets.id, id), eq(noteSets.orgId, orgId)))
  await recordManualAction({ action: "set.keep-as-new", orgId, noteSetId: id, seen })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${id}`)
}

/**
 * "Hører til…": move every page of a set into another set and delete the
 * emptied one (lib/note-set-merge.ts). The target is analyzed again with the
 * new pages. Returns the target so a caller standing on the deleted set's
 * page can go there.
 */
export async function moveIntoNoteSet(
  sourceId: string,
  targetId: string,
): Promise<{ targetId: string }> {
  const orgId = await requireEditableNoteSet(sourceId)
  await assertNotSyncLocked(orgId, [targetId])
  const seen = await observe(sourceId)
  await mergeNoteSetInto(orgId, sourceId, targetId)
  await recordManualAction({
    action: "set.merge",
    orgId,
    noteSetId: sourceId,
    seen,
    after: { targetId, via: "belongs-to" },
  })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${targetId}`)
  return { targetId }
}

/**
 * "Slå sammen" on the home page: the ticked note sets become one. The one
 * with the most pages keeps its id and link, the others move into it
 * (lib/note-set-merge.ts), and it is analyzed again with every page.
 */
export async function mergeNoteSets(ids: string[]): Promise<{ targetId: string }> {
  const orgId = await getOrgId()
  const unique = [...new Set(ids)]
  if (unique.length < 2) throw new Error("Velg minst to notesett")
  const rows = await db
    .select({ id: noteSets.id, pipelineStatus: noteSets.pipelineStatus, createdAt: noteSets.createdAt })
    .from(noteSets)
    .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, unique)))
  if (rows.length !== unique.length) throw new Error("Fant ikke alle notesettene")
  await assertNotSyncLocked(orgId, unique)
  const pages = await countPages(unique)
  const sets = rows.map((r) => ({ ...r, pages: pages.get(r.id) ?? 0 }))
  // Only the target may still be in analysis: a set being analyzed would
  // have its run torn out from under it.
  const busy = sets.filter((s) => s.pipelineStatus !== "done" && s.pipelineStatus !== "failed")
  if (busy.length > 1) throw new Error("Vent til notesettene er ferdig behandlet")
  const target = pickMergeTarget(sets)
  for (const source of sets) {
    if (source.id === target.id) continue
    const seen = await observe(source.id)
    await mergeNoteSetInto(orgId, source.id, target.id)
    await recordManualAction({
      action: "set.merge",
      orgId,
      noteSetId: source.id,
      seen,
      after: { targetId: target.id, via: "merge", picked: unique },
    })
  }
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${target.id}`)
  return { targetId: target.id }
}

/**
 * "Godkjenn" in the home page's selection bar: sign off every ticked set at
 * once, on the same terms as one set's own button (`approveNoteSet`): the
 * pipeline must be done and no review decision open. Sets that do not meet
 * them are left as they are; the count tells the caller how many were approved.
 */
export async function approveNoteSets(ids: string[]): Promise<{ approved: number }> {
  const orgId = await getOrgId()
  const unique = [...new Set(ids)]
  if (unique.length === 0) return { approved: 0 }
  const ready = await db
    .select({ id: noteSets.id })
    .from(noteSets)
    .where(
      and(
        eq(noteSets.orgId, orgId),
        inArray(noteSets.id, unique),
        eq(noteSets.pipelineStatus, "done"),
        isNull(noteSets.reviewReason),
        // A set the sync holds is left alone (lib/note-set-access.ts).
        notInArray(noteSets.externalIngestStatus, [...SYNC_LOCKED_STATUSES]),
      ),
    )
  if (ready.length === 0) return { approved: 0 }
  const readyIds = ready.map((r) => r.id)

  const { user } = await withAuth()
  const seen = await Promise.all(readyIds.map((id) => observe(id)))
  const approvedAt = new Date()
  await db
    .update(noteSets)
    .set({ approvedAt, approvedBy: user?.email ?? null, updatedAt: approvedAt })
    .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, readyIds)))
  for (const [i, id] of readyIds.entries()) {
    await recordManualAction({
      action: "set.approve",
      orgId,
      noteSetId: id,
      seen: seen[i],
      after: { picked: readyIds.length },
    })
  }
  revalidatePath("/notesett")
  revalidatePath("/filer")
  for (const id of readyIds) revalidatePath(`/notesett/${id}`)
  return { approved: readyIds.length }
}
