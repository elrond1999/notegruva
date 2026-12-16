import { describe, expect, it } from "vitest"
import {
  contentChangedAt,
  noteSetStatus,
  noteSetStatusDetail,
  noteSetStatusWarning,
  noteSetStatusHint,
  overviewVoiceCounts,
  NOTE_SET_STATUS_TEXT,
  summarizeVoices,
  unplacedPagesText,
  pendingImageEditsText,
  voicesIncomplete,
  parseVoiceSummary,
  processingStep,
  PROCESSING_STEPS,
  stepCountText,
  type NoteSetStatusInput,
  type VoiceSummary,
} from "./note-set-status.js"

const t = (minutes: number) => new Date(Date.UTC(2026, 9, 16, 12, minutes))

const complete: VoiceSummary = { found: 14, total: 14, missing: [], short: [], hasOverview: true }
const missing: VoiceSummary = {
  found: 12,
  total: 14,
  missing: ["Tuba", "Horn 2"],
  short: [],
  hasOverview: true,
}
const short: VoiceSummary = { found: 14, total: 14, missing: [], short: ["Piccolo"], hasOverview: true }

function set(overrides: Partial<NoteSetStatusInput> = {}): NoteSetStatusInput {
  return {
    pipelineStatus: "done",
    fileCount: 14,
    collecting: false,
    voiceSummary: complete,
    unreviewedPages: 3,
    latestApprovalAt: null,
    pagesAddedAt: null,
    latestPageAt: t(0),
    externalIngestStatus: "idle",
    externalIngestedAt: null,
    ...overrides,
  }
}

describe("noteSetStatus", () => {
  it("is collecting while the set has no pages or pages are still arriving", () => {
    expect(noteSetStatus(set({ fileCount: 0, pipelineStatus: "file_processing" }))).toBe("collecting")
    expect(noteSetStatus(set({ collecting: true, pipelineStatus: "file_processing" }))).toBe("collecting")
    // Even a finished set is collecting again while a new drop is landing.
    expect(noteSetStatus(set({ collecting: true }))).toBe("collecting")
  })

  it("is processing for every non-terminal pipeline state", () => {
    for (const s of ["file_processing", "deduping", "analyzing", "storing"]) {
      expect(noteSetStatus(set({ pipelineStatus: s }))).toBe("processing")
    }
  })

  it("is failed when the pipeline failed", () => {
    expect(noteSetStatus(set({ pipelineStatus: "failed" }))).toBe("failed")
  })

  it("reports missing voices for missing and for possibly-short voices", () => {
    expect(noteSetStatus(set({ voiceSummary: missing }))).toBe("missing_voices")
    expect(noteSetStatus(set({ voiceSummary: short }))).toBe("missing_voices")
  })

  it("is in review when nothing is known to be missing, including before a summary exists", () => {
    expect(noteSetStatus(set())).toBe("in_review")
    expect(noteSetStatus(set({ voiceSummary: null }))).toBe("in_review")
    expect(
      noteSetStatus(set({ voiceSummary: { ...complete, hasOverview: false } })),
    ).toBe("in_review")
  })

  it("is reviewed once every page has a verdict, but missing voices come first", () => {
    expect(noteSetStatus(set({ unreviewedPages: 0 }))).toBe("reviewed")
    expect(noteSetStatus(set({ unreviewedPages: 1 }))).toBe("in_review")
    expect(noteSetStatus(set({ unreviewedPages: 0, voiceSummary: missing }))).toBe("missing_voices")
  })

  it("goes back to review when a page with no verdict arrives", () => {
    // The page counts are live: a new page is one more unreviewed page.
    expect(noteSetStatus(set({ unreviewedPages: 0, pagesAddedAt: t(6) }))).toBe("reviewed")
    expect(noteSetStatus(set({ unreviewedPages: 1, pagesAddedAt: t(6) }))).toBe("in_review")
  })

  it("is syncing while the upload runs, whatever else is true", () => {
    expect(noteSetStatus(set({ externalIngestStatus: "running", unreviewedPages: 0 }))).toBe("syncing")
    expect(noteSetStatus(set({ externalIngestStatus: "queued", voiceSummary: missing }))).toBe("syncing")
  })

  it("is synced after a sync that covers every page and every approval", () => {
    expect(
      noteSetStatus(set({ unreviewedPages: 0, latestApprovalAt: t(5), externalIngestStatus: "done", externalIngestedAt: t(6) })),
    ).toBe("synced")
    // Sets synced before page verdicts existed stay synced.
    expect(noteSetStatus(set({ externalIngestStatus: "done", externalIngestedAt: t(6) }))).toBe("synced")
  })

  it("leaves synced when pages arrive after the sync", () => {
    const s = set({
      externalIngestStatus: "done",
      externalIngestedAt: t(6),
      pagesAddedAt: t(9),
      voiceSummary: missing,
    })
    expect(noteSetStatus(s)).toBe("missing_voices")
    expect(noteSetStatus({ ...s, voiceSummary: complete, unreviewedPages: 0 })).toBe("reviewed")
  })

  it("leaves synced when a page is approved after the sync, since the archive lacks it", () => {
    const s = set({ unreviewedPages: 0, externalIngestStatus: "done", externalIngestedAt: t(6), latestApprovalAt: t(5) })
    expect(noteSetStatus(s)).toBe("synced")
    expect(noteSetStatus({ ...s, latestApprovalAt: t(7) })).toBe("reviewed")
  })

  it("stays reviewed after a failed sync so it can be retried", () => {
    const s = set({ unreviewedPages: 0, externalIngestStatus: "failed" })
    expect(noteSetStatus(s)).toBe("reviewed")
    expect(noteSetStatusDetail(s, "reviewed")).toBe("forrige opplasting feilet")
  })
})

describe("processingStep", () => {
  it("numbers the four steps of a run, in the order a set passes them", () => {
    expect(PROCESSING_STEPS.map((s) => processingStep(s.pipelineStatus))).toEqual([
      { number: 1, total: 4, text: "Leser sidene" },
      { number: 2, total: 4, text: "Ser etter like sider" },
      { number: 3, total: 4, text: "Finner stemmene" },
      { number: 4, total: 4, text: "Lagrer" },
    ])
    expect(stepCountText({ number: 3, total: 4, text: "Finner stemmene" })).toBe("Steg 3 av 4")
  })

  it("is null when the set is not being processed", () => {
    for (const s of ["done", "failed", "", null, undefined]) expect(processingStep(s)).toBeNull()
  })

  it("covers every state noteSetStatus calls processing", () => {
    for (const s of PROCESSING_STEPS) {
      expect(noteSetStatus(set({ pipelineStatus: s.pipelineStatus }))).toBe("processing")
    }
  })
})

describe("noteSetStatusDetail", () => {
  it("names the step a set being processed is at", () => {
    const s = set({ pipelineStatus: "analyzing" })
    expect(noteSetStatusDetail(s, noteSetStatus(s))).toBe("Finner stemmene")
    expect(noteSetStatusDetail(set({ pipelineStatus: "file_processing" }), "processing")).toBe("Leser sidene")
  })

  it("names the missing voices, or counts the short ones", () => {
    expect(noteSetStatusDetail(set({ voiceSummary: missing }), "missing_voices")).toBe(
      "mangler Tuba, Horn 2",
    )
    expect(noteSetStatusDetail(set({ voiceSummary: short }), "missing_voices")).toBe(
      "1 stemme kan mangle sider",
    )
  })

  it("says a set with only a score is ready, with nothing missing", () => {
    const scoreOnly = { found: 0, total: 0, missing: [], short: [], hasOverview: true, scoreOnly: true }
    expect(noteSetStatus(set({ voiceSummary: scoreOnly }))).toBe("in_review")
    expect(noteSetStatusDetail(set({ voiceSummary: scoreOnly }), "in_review")).toBe("kun partitur")
    expect(noteSetStatusDetail(set({ voiceSummary: scoreOnly }), "in_review", { voiceListShown: true })).toBe(
      "kun partitur",
    )
  })

  it("reads the score-only mark back from the stored summary", () => {
    expect(parseVoiceSummary({ found: 0, total: 0, missing: [], short: [], hasOverview: true, scoreOnly: true })).toEqual({
      found: 0,
      total: 0,
      missing: [],
      short: [],
      hasOverview: true,
      scoreOnly: true,
    })
  })

  it("gives the ratio for a complete set, and says when there is no overview", () => {
    expect(noteSetStatusDetail(set(), "in_review")).toBe("14 av 14 stemmer")
    expect(
      noteSetStatusDetail(set({ voiceSummary: { ...complete, hasOverview: false } }), "in_review"),
    ).toBe("ingen oversiktsside å sjekke mot")
    // The set's own page says it above the voice table instead.
    expect(
      noteSetStatusDetail(set({ voiceSummary: { ...complete, hasOverview: false } }), "in_review", {
        voiceListShown: true,
      }),
    ).toBeNull()
    expect(noteSetStatusDetail(set({ voiceSummary: null }), "in_review")).toBeNull()
  })

  it("says nothing for the stages whose label is enough", () => {
    expect(noteSetStatusDetail(set(), "processing")).toBeNull()
    // A reviewed set keeps its voice count: there is no sign-off to show instead.
    expect(noteSetStatusDetail(set({ unreviewedPages: 0 }), "reviewed")).toBe("14 av 14 stemmer")
    expect(noteSetStatusDetail(set(), "synced")).toBeNull()
  })
})

describe("image edits that wait", () => {
  it("words one page and several", () => {
    expect(pendingImageEditsText(1)).toBe("1 side er endret")
    expect(pendingImageEditsText(4)).toBe("4 sider er endret")
  })
})

describe("pages with no voice", () => {
  const unplaced = (n: number): VoiceSummary => ({ ...complete, unplaced: n })

  it("words one page and several", () => {
    expect(unplacedPagesText(1)).toBe("1 ukategorisert")
    expect(unplacedPagesText(5)).toBe("5 ukategorisert")
  })

  it("never changes the status or the detail", () => {
    const s = set({ voiceSummary: unplaced(5) })
    expect(noteSetStatus(s)).toBe("in_review")
    expect(noteSetStatusDetail(s, "in_review")).toBe("14 av 14 stemmer")
    expect(noteSetStatus(set({ voiceSummary: unplaced(5), unreviewedPages: 0 }))).toBe("reviewed")
    expect(voicesIncomplete(unplaced(5))).toBe(false)
  })

  it("warns beside every status of an analyzed set", () => {
    const s = set({ voiceSummary: unplaced(5) })
    for (const status of ["missing_voices", "in_review", "reviewed", "syncing", "synced"] as const) {
      expect(noteSetStatusWarning(s, status)).toBe("5 ukategorisert")
    }
    expect(noteSetStatusWarning(set({ voiceSummary: unplaced(1) }), "in_review")).toBe("1 ukategorisert")
  })

  it("stays quiet when the count is out of date, zero or not known", () => {
    const s = set({ voiceSummary: unplaced(5) })
    for (const status of ["collecting", "processing", "failed"] as const) {
      expect(noteSetStatusWarning(s, status)).toBeNull()
    }
    expect(noteSetStatusWarning(set({ voiceSummary: unplaced(0) }), "in_review")).toBeNull()
    // A summary stored before the count existed.
    expect(noteSetStatusWarning(set(), "in_review")).toBeNull()
    expect(noteSetStatusWarning(set({ voiceSummary: null }), "in_review")).toBeNull()
  })

  it("is carried from the live validation into the stored shape", () => {
    const live = { foundCount: 2, totalCount: 2, missingNames: [], shortNames: [], hasOverview: true }
    expect(summarizeVoices({ ...live, unplacedCount: 3 }).unplaced).toBe(3)
    expect(summarizeVoices({ ...live, unplacedCount: 0 }).unplaced).toBe(0)
    expect("unplaced" in summarizeVoices(live)).toBe(false)
  })
})

describe("contentChangedAt", () => {
  it("takes the newer of sorting and direct uploads", () => {
    expect(contentChangedAt(null, null)).toBeNull()
    expect(contentChangedAt(t(3), null)).toEqual(t(3))
    expect(contentChangedAt(null, t(4))).toEqual(t(4))
    expect(contentChangedAt(t(3), t(4))).toEqual(t(4))
    expect(contentChangedAt(t(5), t(4))).toEqual(t(5))
  })
})

describe("overviewVoiceCounts", () => {
  const summary = (over: Partial<VoiceSummary>): VoiceSummary => ({
    found: 3,
    total: 3,
    missing: [],
    short: [],
    hasOverview: true,
    ...over,
  })

  it("counts against the overview page's list", () => {
    expect(overviewVoiceCounts(summary({ found: 16, total: 18 }))).toEqual({ voicesFound: 16, voicesTotal: 18 })
  })

  it("has no total without an overview, also when the scanned voices are stored as one", () => {
    expect(overviewVoiceCounts(summary({ hasOverview: false }))).toEqual({ voicesFound: 3, voicesTotal: 0 })
    expect(overviewVoiceCounts(null)).toEqual({ voicesFound: 0, voicesTotal: 0 })
  })
})

describe("parseVoiceSummary", () => {
  it("round-trips a stored summary and rejects anything else", () => {
    expect(parseVoiceSummary(missing)).toEqual(missing)
    expect(parseVoiceSummary(null)).toBeNull()
    expect(parseVoiceSummary("x")).toBeNull()
    expect(parseVoiceSummary({ found: 1 })).toBeNull()
    expect(parseVoiceSummary({ ...missing, missing: [1] })).toBeNull()
  })

  it("reads the count of pages with no voice, and old rows without it", () => {
    expect(parseVoiceSummary({ ...complete, unplaced: 5 })).toEqual({ ...complete, unplaced: 5 })
    expect(parseVoiceSummary({ ...complete, unplaced: 0 })).toEqual({ ...complete, unplaced: 0 })
    const old = parseVoiceSummary(complete)
    expect(old).toEqual(complete)
    expect(old && "unplaced" in old).toBe(false)
    // A bad value is dropped, the rest of the row still reads.
    for (const bad of ["5", -1, 1.5, null]) {
      const parsed = parseVoiceSummary({ ...complete, unplaced: bad })
      expect(parsed).toEqual(complete)
      expect(parsed && "unplaced" in parsed).toBe(false)
    }
  })
})

describe("noteSetStatusHint", () => {
  it("drops 'Ingen kjente mangler' when a warning is shown", () => {
    expect(noteSetStatusHint("in_review", true)).toBe("Se over sidene og godkjenn dem.")
    expect(noteSetStatusHint("in_review", false)).toMatch(/^Ingen kjente mangler/)
  })

  it("keeps the stage's own hint for other stages", () => {
    expect(noteSetStatusHint("missing_voices", true)).toBe(NOTE_SET_STATUS_TEXT.missing_voices.hint)
  })
})
