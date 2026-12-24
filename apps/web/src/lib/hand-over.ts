/**
 * A page that lost its place to another scan of it hands the place over
 * (docs/spec.md, *Dedupe*): the scan now in use takes its position and what a
 * person set on it by hand, as "Foretrekk denne" would (swapDuplicatePrimary
 * in notesett/[id]/actions.ts).
 *
 * Both passes that pair two scans call it: the dedupe stage (run-dedupe.ts)
 * and voice dedupe (run-analyze.ts). Which page hands over to which is theirs
 * to say (lib/later-scan.ts for a page a person marked). Call it after the
 * pass has linked the duplicates in the draft (`linkVersion`).
 */
import type { SetDraft } from "@/lib/set-draft"
import { isOffVoice } from "@/lib/voice-unassigned"

export function handOverPlace(draft: SetDraft, loserId: string, winnerId: string): void {
  const old = draft.pages.get(loserId)
  const winner = draft.pages.get(winnerId)
  if (!old || !winner) return
  // A page hands over once. A re-run clears the duplicate links, so the same
  // pair is found again on every re-run, and by then the new scan may have a
  // voice or a place a person gave it. The old page remembers the scan it
  // handed over to (files.handed_over_to_id). While that scan is the version
  // in use, or lost to it in this run and so speaks for the page itself, the
  // old page has nothing more to give. The memory ends when the old page is
  // back in use (forgetHandOvers, and promoteVersion in lib/page-review.ts).
  const heirId = old.handedOverToId
  if (heirId === winnerId) return
  if (heirId && draft.pages.get(heirId)?.duplicateOfId === winnerId) return

  old.handedOverToId = winnerId
  winner.sortOrder = old.sortOrder
  if (old.assignedInstrumentSource === "manual") {
    winner.assignedInstrument = old.assignedInstrument
    winner.assignedInstrumentSource = "manual"
  }
  // Never the empty category of a page taken off its voice: the new scan is
  // read like any new page, or it would get no voice either.
  if (old.pageCategorySource === "manual" && !isOffVoice(old)) {
    winner.pageCategory = old.pageCategory
    winner.pageCategorySource = "manual"
  }
}

/**
 * A page the run left in use holds its own voice and place again, so an
 * earlier hand-over is history: if a scan replaces it later, it hands over
 * what it has by then.
 *
 * Runs after voice dedupe, the last pass that pairs scans. Earlier, a page
 * that only voice dedupe pairs with its new scan would look "in use", lose
 * its memory, and hand over again on every re-run.
 */
export function forgetHandOvers(draft: SetDraft): void {
  for (const page of draft.pages.values()) if (page.duplicateOfId === null) page.handedOverToId = null
}
