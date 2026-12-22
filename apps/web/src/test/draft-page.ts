import type { DraftPage } from "@/lib/set-draft"

/** A page as an analysis reads it (lib/set-draft.ts): read, with nothing found yet. */
export function draftPage(id: string, over: Partial<DraftPage> = {}): DraftPage {
  return {
    id,
    status: "done",
    originalName: `${id}.png`,
    sourceId: null,
    sourcePageNumber: null,
    sortOrder: 0,
    createdAt: new Date("2026-12-20T12:00:00Z"),
    cleanAnalysis: { isBlank: false },
    scanCut: null,
    pencilMarks: null,
    duplicateOfId: null,
    handedOverToId: null,
    versionPickedAt: null,
    ignoredAt: null,
    ignoredSource: null,
    pageCategory: null,
    pageCategorySource: null,
    voiceUnassignedAt: null,
    assignedInstrument: null,
    assignedInstrumentSource: null,
    rescanRequestedAt: null,
    pageApprovedAt: null,
    ...over,
  }
}
