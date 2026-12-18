"use server"

import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { and, eq, notInArray } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { getOrgId } from "@/lib/auth"
import { kickProcessing } from "@/lib/ingest-kick"
import { resetFailedFile } from "@/lib/reprocess"
import { placeStagingPages, placeUnsortedPages, resortStagingPages, type PlaceTarget } from "@/lib/ingest-grouping"
import { countUnsortedPages } from "@/lib/staging-area"
import { SYNC_LOCKED_STATUSES } from "@/lib/sync-lock"
import { recordManualAction } from "@/lib/manual-actions"
import { isMusicSuggestion } from "@/lib/music-suggestions"
import { dismissSuggestions } from "@/lib/staging-suggestions"
import { readEditedStagingPages, rerunStagingOcr, setStagingIgnored, setStagingRescan } from "@/lib/staging-page-actions"
import { withAuth } from "@workos-inc/authkit-nextjs"

/**
 * "Nytt notesett" / "Hører til…" on a batch's unsorted pages in the files
 * view: all of them, or one uploaded file's, go to a new set or into the
 * chosen one (lib/ingest-grouping.ts, `placeUnsortedPages`).
 */
export async function placeUnsorted(
  batchId: string,
  documentId: string | null,
  target: PlaceTarget,
): Promise<{ noteSetId: string }> {
  const orgId = await getOrgId()
  const { noteSetId, moved } = await placeUnsortedPages(orgId, batchId, { documentId, target })
  await recordManualAction({
    action: "pages.place",
    orgId,
    noteSetId,
    after: { from: "batch", batchId, documentId, target: target.kind, moved },
  })
  revalidatePath("/filer")
  revalidatePath("/notesett")
  revalidatePath(`/notesett/${noteSetId}`)
  return { noteSetId }
}

/**
 * "Nytt notesett" / "Legg i notesett…" in the staging area (the *Usorterte
 * sider* tab): the picked pages go to a new set or into the chosen one
 * (lib/ingest-grouping.ts, `placeStagingPages`).
 */
export async function placePages(fileIds: string[], target: PlaceTarget): Promise<{ noteSetId: string }> {
  const orgId = await getOrgId()
  const { noteSetId, moved } = await placeStagingPages(orgId, fileIds, target)
  await recordManualAction({
    action: "pages.place",
    orgId,
    noteSetId,
    fileIds,
    after: { from: "staging", target: target.kind, moved },
  })
  revalidatePath("/filer")
  revalidatePath("/notesett")
  revalidatePath(`/notesett/${noteSetId}`)
  return { noteSetId }
}

/**
 * "Legg i «…»" on a suggestion (the staging area, or the banner on the set's
 * page): the unsorted pages go into the set they may belong to
 * (lib/staging-suggestions.ts). A refusal comes back as a value, so the
 * member reads it (a thrown message never reaches the browser in prod).
 */
export async function acceptSuggestion(
  fileIds: string[],
  noteSetId: string,
): Promise<{ ok: true } | { error: string }> {
  const orgId = await getOrgId()
  try {
    // A suggestion by the music on the pages is logged as such, so the
    // report can tell how often those are taken (lib/music-report.ts).
    const from = (await isMusicSuggestion(orgId, fileIds, noteSetId)) ? "music" : "suggestion"
    const { moved } = await placeStagingPages(orgId, fileIds, { kind: "existing", noteSetId })
    await recordManualAction({
      action: "pages.place",
      orgId,
      noteSetId,
      fileIds,
      after: { from, target: "existing", moved },
    })
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Kunne ikke legge sidene i notesettet" }
  }
  // No revalidatePath: any revalidatePath re-renders the page the action
  // was called from. Both callers refresh themselves: the staging area at
  // once, the set page once its queue of saves is empty.
  return { ok: true }
}

/**
 * "Ikke her" on a suggestion: these pages are not suggested for this set
 * again. They stay in the staging area.
 */
export async function dismissSuggestion(fileIds: string[], noteSetId: string): Promise<{ dismissed: number }> {
  const orgId = await getOrgId()
  const music = await isMusicSuggestion(orgId, fileIds, noteSetId)
  const dismissed = await dismissSuggestions(orgId, fileIds, noteSetId)
  if (dismissed > 0) {
    await recordManualAction({
      action: "pages.suggestion.dismiss",
      orgId,
      noteSetId,
      fileIds,
      after: { dismissed, ...(music ? { from: "music" } : {}) },
    })
  }
  // No revalidatePath: it would re-render the page the click came from in
  // the response, and both callers already deal with that themselves. The
  // set page hides the banner at once and needs nothing more; the staging
  // area refreshes once. A set page render reads the whole staging area, so
  // a second render per click held the web machine up for seconds on
  // 2026-12-16 (docs/spec/processing-pipeline.md, *Fast requests on the web
  // machine*).
  return { dismissed }
}

/**
 * "Kjør OCR på nytt" in the staging area's selection bar: the picked pages
 * are read again from their raw scans (lib/staging-page-actions.ts). Returns how
 * many were queued; pages already in work are skipped.
 */
export async function rerunOcr(fileIds: string[]): Promise<{ queued: number }> {
  const orgId = await getOrgId()
  const queued = await rerunStagingOcr(orgId, fileIds)
  let count = 0
  for (const [holderId, ids] of queued) {
    count += ids.length
    await recordManualAction({ action: "pages.ocr.rerun", orgId, noteSetId: holderId, fileIds: ids })
  }
  revalidatePath("/filer")
  return { queued: count }
}

/**
 * "Roter" in the staging area's menu, after the browser stored the turned
 * images (`storeImageEdit`): the workers read them (lib/staging-page-actions.ts).
 */
export async function readEditedPages(fileIds: string[]): Promise<{ queued: number }> {
  const orgId = await getOrgId()
  const queued = await readEditedStagingPages(orgId, fileIds)
  revalidatePath("/filer")
  return { queued: [...queued.values()].reduce((n, ids) => n + ids.length, 0) }
}

/** "Ignorer" / "Ta med igjen" in the staging area. */
export async function ignorePages(fileIds: string[], ignored: boolean): Promise<{ changed: number }> {
  const orgId = await getOrgId()
  const changed = await setStagingIgnored(orgId, fileIds, ignored)
  let count = 0
  for (const [holderId, ids] of changed) {
    count += ids.length
    await recordManualAction({ action: ignored ? "page.ignore" : "page.unignore", orgId, noteSetId: holderId, fileIds: ids })
  }
  revalidatePath("/filer")
  return { changed: count }
}

/** "Trenger ny skann" (or "Fjern merket") on pages in the staging area. */
export async function markPagesRescan(fileIds: string[], requested: boolean): Promise<{ changed: number }> {
  const orgId = await getOrgId()
  const { user } = await withAuth()
  const changed = await setStagingRescan(orgId, fileIds, requested, user?.email ?? null)
  let count = 0
  for (const [holderId, n] of changed) {
    count += n
    await recordManualAction({ action: "page.rescan.set", orgId, noteSetId: holderId, fileIds, after: { requested, changed: n } })
  }
  revalidatePath("/filer")
  revalidatePath("/ny-skann")
  return { changed: count }
}

/**
 * "Sorter på nytt" in the staging area: the batch grouping runs again on the
 * picked pages (lib/ingest-grouping.ts, `resortStagingPages`). Returns the
 * sets made and how many pages went into them.
 */
export async function resortPages(fileIds: string[]): Promise<{ noteSetIds: string[]; sorted: number }> {
  const orgId = await getOrgId()
  const result = await resortStagingPages(orgId, fileIds)
  for (const noteSetId of result.noteSetIds) {
    await recordManualAction({ action: "pages.place", orgId, noteSetId, fileIds, after: { from: "resort" } })
  }
  revalidatePath("/filer")
  revalidatePath("/notesett")
  return result
}

/** The top bar's count of unsorted pages, refreshed by the client as the
 *  user moves around. */
export async function unsortedPageCount(): Promise<number> {
  return countUnsortedPages(await getOrgId())
}

/**
 * "Prøv igjen" on an uploaded file with failed pages: queue those pages
 * again. Pages are scoped through their note set's org, since a file row
 * carries no org of its own (lib/note-set-access.ts).
 */
export async function retryDocument(documentId: string): Promise<{ retried: number }> {
  const orgId = await getOrgId()
  const failed = await db
    .select({ id: files.id })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(
      and(
        eq(files.batchDocumentId, documentId),
        eq(files.status, "failed"),
        eq(noteSets.orgId, orgId),
        // A set the sync holds is left alone (lib/note-set-access.ts).
        notInArray(noteSets.externalIngestStatus, [...SYNC_LOCKED_STATUSES]),
      ),
    )
  const retried = new Map<string, string[]>()
  for (const { id } of failed) {
    const noteSetId = await resetFailedFile(id)
    if (noteSetId) retried.set(noteSetId, [...(retried.get(noteSetId) ?? []), id])
  }
  for (const [noteSetId, fileIds] of retried) {
    await recordManualAction({ action: "pages.retry", orgId, noteSetId, fileIds, after: { documentId } })
    await kickProcessing(noteSetId, orgId)
    revalidatePath(`/notesett/${noteSetId}`)
  }
  revalidatePath("/filer")
  revalidatePath("/notesett")
  return { retried: failed.length }
}
