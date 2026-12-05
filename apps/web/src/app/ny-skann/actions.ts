"use server"

import { revalidatePath } from "next/cache"
import { getOrgId } from "@/lib/auth"
import { requireNoteSetOrgId } from "@/lib/note-set-access"
import { countRescanPages, setRescanRequested } from "@/lib/rescan"
import { observe, recordManualAction } from "@/lib/manual-actions"

/** "Fjern merket" on the list: clears the voice's flagged pages. */
export async function clearRescan(noteSetId: string, fileIds: string[]): Promise<void> {
  const orgId = await requireNoteSetOrgId(noteSetId)
  const seen = await observe(noteSetId, fileIds)
  await setRescanRequested({ noteSetId, fileIds, requested: false, by: null })
  await recordManualAction({
    action: "page.rescan.set",
    orgId,
    noteSetId,
    fileIds,
    seen,
    after: { requested: false },
  })
  revalidatePath("/ny-skann")
  revalidatePath(`/notesett/${noteSetId}`)
}

/** The top bar's count, refreshed by the client as the user moves around. */
export async function rescanPageCount(): Promise<number> {
  return countRescanPages(await getOrgId())
}
