import type { AssignedInstrument, PageCategory, PageEntry } from "@/app/_components/types"
import { withoutManualVoice } from "@/lib/expected-variants"
import type { VoiceIdentity } from "@/lib/voice-names"
import type { SavePatch } from "./background-saves"
import type { SetView } from "./use-background-saves"

/**
 * The patches the set's page shows while a small change is saved
 * (use-background-saves.ts). Each one does to the page's data what the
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
