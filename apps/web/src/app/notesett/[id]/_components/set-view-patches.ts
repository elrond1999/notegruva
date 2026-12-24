import type { AssignedInstrument, PageCategory, PageEntry } from "@/app/_components/types"
import type { SavePatch } from "@/app/_components/save-queue"
import { withoutManualVoice } from "@/lib/expected-variants"
import { withPageVerdict, type PageVerdict } from "@/lib/page-verdict"
import type { VoiceIdentity } from "@/lib/voice-names"
import type { SetView } from "./use-background-saves"

/**
 * The patches the set's page shows while a small change is saved
 * (app/_components/save-queue.ts). Each one does to the page's data what the
 * server action does to the rows, as far as the page can tell without the
 * server: the next render replaces the guess with what the server made.
 */

function patchPages(ids: readonly string[], change: (page: PageEntry) => PageEntry): SavePatch<SetView> {
  const set = new Set(ids)
  return (view) => ({ ...view, pages: view.pages.map((p) => (set.has(p.id) ? change(p) : p)) })
}

/** A page put on a voice (`updateAssignedInstrument`): an instrument page of its own. */
export function assignVoice(pageId: string, instrument: AssignedInstrument): SavePatch<SetView> {
  return patchPages([pageId], (p) => ({
    ...p,
    assignedInstrument: instrument,
    assignedInstrumentSource: "manual",
    pageCategory: "instrument",
    pageCategorySource: p.pageCategory === "instrument" ? p.pageCategorySource : "manual",
    duplicateOfId: null,
  }))
}

/** A page taken off its voice (`unassignVoicePage`). */
export function unassignVoice(pageId: string): SavePatch<SetView> {
  return patchPages([pageId], (p) => ({
    ...p,
    assignedInstrument: null,
    assignedInstrumentSource: null,
    pageCategory: null,
    pageCategorySource: "manual",
  }))
}

/** A voice's pages moved to another voice (`mergeVoiceInto`). */
export function moveToVoice(pageIds: readonly string[], voice: VoiceIdentity): SavePatch<SetView> {
  // The target is a voice the set has, so its row has a key and a number;
  // the defaults only keep the type whole until the render replaces it.
  const instrument: AssignedInstrument = { ...voice, key: voice.key ?? "", voice: voice.voice ?? 1 }
  return patchPages(pageIds, (p) => ({ ...p, assignedInstrument: instrument, assignedInstrumentSource: "manual" }))
}

/** "Ny skann" set or cleared on pages (`markRescan`). */
export function markRescanPages(pageIds: readonly string[], requested: boolean): SavePatch<SetView> {
  const at = requested ? new Date().toISOString() : null
  return patchPages(pageIds, (p) => ({ ...p, rescanRequestedAt: at }))
}

/** Pages that leave the set (a move, a split): their hidden versions go with them. */
export function withoutPages(pageIds: readonly string[]): SavePatch<SetView> {
  const set = new Set(pageIds)
  return (view) => ({
    ...view,
    pages: view.pages.filter((p) => !set.has(p.id) && !(p.duplicateOfId && set.has(p.duplicateOfId))),
  })
}

/** A hidden version made a page of its own (`unlinkDuplicate`). */
export function unlinkPage(pageId: string): SavePatch<SetView> {
  return patchPages([pageId], (p) => ({ ...p, duplicateOfId: null }))
}

/**
 * Another version of a page taken into use (`promoteVersion` in
 * lib/page-review.ts): it takes over the page's voice, category, place and
 * cover, and the other versions hang on it and lose their approval.
 */
export function swapVersion(keepId: string, demoteId: string): SavePatch<SetView> {
  return (view) => {
    const keep = view.pages.find((p) => p.id === keepId)
    const demoted = view.pages.find((p) => p.id === demoteId)
    const rootId = demoted?.duplicateOfId ?? demoteId
    const root = view.pages.find((p) => p.id === rootId)
    if (!keep || !root || rootId === keepId || keep.duplicateOfId !== rootId || keep.ignoredAt) return view
    return {
      ...view,
      pages: view.pages.map((p) => {
        if (p.id === keepId) {
          return {
            ...p,
            duplicateOfId: null,
            pageCategory: root.pageCategory,
            pageCategorySource: root.pageCategorySource,
            assignedInstrument: root.assignedInstrument,
            assignedInstrumentSource: root.assignedInstrumentSource,
            sortOrder: root.sortOrder,
          }
        }
        if (p.id !== rootId && p.duplicateOfId !== rootId) return p
        return { ...p, duplicateOfId: keepId, pageApprovedAt: null }
      }),
      coverFileId: view.coverFileId === rootId ? keepId : view.coverFileId,
    }
  }
}

/**
 * Verdicts given in the lightbox (`setPageVerdict`), null for one taken away.
 * When the version in use is ignored, another live one takes its place, by
 * choice `useInstead` (`keepPageInSet` in lib/page-review.ts).
 */
export function setVerdicts(
  verdicts: ReadonlyArray<readonly [pageId: string, verdict: PageVerdict | null]>,
  useInstead?: string,
): SavePatch<SetView> {
  const byId = new Map(verdicts)
  return (view) => {
    const pages = view.pages.map((p) => {
      const verdict = byId.get(p.id)
      return verdict === undefined ? p : withPageVerdict(p, verdict)
    })
    let next: SetView = { ...view, pages }
    for (const page of pages) {
      if (byId.get(page.id) !== "ignored" || page.duplicateOfId) continue
      const live = pages.filter((p) => p.duplicateOfId === page.id && !p.ignoredAt)
      const instead = live.find((p) => p.id === useInstead) ?? live[0]
      if (instead) next = swapVersion(instead.id, page.id)(next)
    }
    return next
  }
}

/** "Merk som oversikt", "Merk som partitur" and back (`updatePageCategory`). */
export function setPageCategory(pageId: string, category: PageCategory | null): SavePatch<SetView> {
  return patchPages([pageId], (p) => ({ ...p, pageCategory: category, pageCategorySource: "manual" }))
}

/** "Merk som forside" (`updateCoverFile`). */
export function setCover(pageId: string | null): SavePatch<SetView> {
  return (view) => ({ ...view, coverFileId: pageId })
}

/** "Fjern stemmen" on a hand-made voice with no pages (`removeVoice`, the same match). */
export function removeExpectedVoice(voice: VoiceIdentity): SavePatch<SetView> {
  return (view) => ({
    ...view,
    expectedInstruments: view.expectedInstruments ? withoutManualVoice(view.expectedInstruments, voice) : null,
  })
}
