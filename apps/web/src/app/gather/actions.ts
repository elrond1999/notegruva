"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { getOrgId } from "@/lib/auth"
import { STAGING_HREF } from "@/lib/staging-href"
import { observe, recordManualAction } from "@/lib/manual-actions"
import { requireEditableNoteSet, requireFileOrg, requireNoteSetOrgId } from "@/lib/note-set-access"
import { orgHasFeature } from "@/lib/org-features"
import { countGather, gatherPages, undoGather } from "@/lib/text-gather"
import type { GatherAnswer, GatherRequest, GatherResult } from "@/lib/text-gather-types"

/** More lines, or longer ones, than a person picks on a page. */
const MAX_TEXTS = 5
const MAX_TEXT_LENGTH = 200

const cleanTexts = (texts: string[]) => texts.slice(0, MAX_TEXTS).map((t) => String(t).slice(0, MAX_TEXT_LENGTH))

/** How many pages have every one of the texts. Null without the flag. */
export async function gatherCount(fileId: string, onSet: string | null, texts: string[]): Promise<GatherAnswer | null> {
  const { orgId } = await requireFileOrg(fileId)
  if (onSet !== null) await requireNoteSetOrgId(onSet)
  return (await orgHasFeature(orgId, "gather")) ? countGather(orgId, onSet, fileId, cleanTexts(texts)) : null
}

/**
 * "Hent sidene" on a set's page, "Nytt notesett" and "Legg i «…»" in the
 * staging area: the pages with the picked text go into one set
 * (lib/text-gather.ts). A refusal comes back as a value, so the member reads it.
 */
export async function gatherIntoSet(onSet: string | null, request: GatherRequest): Promise<GatherResult> {
  const orgId = onSet === null ? await getOrgId() : await requireEditableNoteSet(onSet)
  if (!(await orgHasFeature(orgId, "gather"))) return { error: "Dette er ikke tilgjengelig for korpset" }
  const texts = cleanTexts(request.texts)
  const seen = new Map<string | null, Awaited<ReturnType<typeof observe>>>()
  try {
    const { result, moves } = await gatherPages(orgId, onSet, { ...request, texts }, async (planned) => {
      for (const move of planned) {
        if (move.fromNoteSetId) seen.set(move.fromNoteSetId, await observe(move.fromNoteSetId, move.fileIds))
      }
    })
    if (!("ok" in result)) return result
    for (const move of moves) {
      // Like the other moves: on the set the pages left, or the one unsorted pages went to.
      await recordManualAction({
        action: "pages.gather",
        orgId,
        noteSetId: move.fromNoteSetId ?? result.noteSetId,
        fileIds: move.fileIds,
        seen: seen.get(move.fromNoteSetId) ?? null,
        after: {
          from: move.fromNoteSetId ? "set" : "staging",
          targetId: result.noteSetId,
          texts,
          moved: move.fileIds.length,
          confirmed: request.confirmed,
        },
      })
      if (move.fromNoteSetId) revalidatePath(`/notesett/${move.fromNoteSetId}`)
    }
    revalidatePath("/notesett")
    revalidatePath("/filer")
    revalidatePath(`/notesett/${result.noteSetId}`)
    return result
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Kunne ikke hente sidene" }
  }
}

/**
 * "Angre" on the set's page: every gathered page goes back where it came from.
 * A set that only held gathered pages is gone afterwards, so the action
 * redirects to the staging area (see `movePagesToStaging` for why here).
 */
export async function undoGatheredPages(noteSetId: string, gatherId: string): Promise<{ ok: true } | { error: string }> {
  const orgId = await requireEditableNoteSet(noteSetId)
  let sourceDeleted = false
  try {
    const seen = await observe(noteSetId)
    const undone = await undoGather(orgId, noteSetId, gatherId)
    sourceDeleted = undone.sourceDeleted
    for (const from of new Set(undone.pages.map((p) => p.fromNoteSetId))) {
      const fileIds = undone.pages.filter((p) => p.fromNoteSetId === from).map((p) => p.fileId)
      await recordManualAction({
        action: "pages.gather.undo",
        orgId,
        noteSetId,
        fileIds,
        seen,
        after: { to: from ? "set" : "staging", targetId: from, moved: fileIds.length },
      })
      if (from) revalidatePath(`/notesett/${from}`)
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Kunne ikke angre" }
  }
  revalidatePath("/notesett")
  revalidatePath("/filer")
  if (sourceDeleted) redirect(STAGING_HREF)
  revalidatePath(`/notesett/${noteSetId}`)
  return { ok: true }
}
