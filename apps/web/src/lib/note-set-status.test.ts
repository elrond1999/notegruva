import { describe, expect, it } from "vitest"
import {
  approvalIsCurrent,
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
    approvedAt: null,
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

  it("is complete when nothing is known to be missing, including before a summary exists", () => {
    expect(noteSetStatus(set())).toBe("voices_complete")
    expect(noteSetStatus(set({ voiceSummary: null }))).toBe("voices_complete")
    expect(
      noteSetStatus(set({ voiceSummary: { ...complete, hasOverview: false } })),
    ).toBe("voices_complete")
  })

  it("is approved once signed off, even with missing voices", () => {
    expect(noteSetStatus(set({ approvedAt: t(5) }))).toBe("approved")
    expect(noteSetStatus(set({ approvedAt: t(5), voiceSummary: missing }))).toBe("approved")
  })

  it("drops the approval when pages arrive after it", () => {
    // Sorted in after the sign-off.
    expect(noteSetStatus(set({ approvedAt: t(5), pagesAddedAt: t(6) }))).toBe("voices_complete")
    // Dropped straight onto the set's page after the sign-off.
    expect(noteSetStatus(set({ approvedAt: t(5), latestPageAt: t(6) }))).toBe("voices_complete")
    // Pages merged in keep their old created_at; pagesAddedAt is what counts.
    expect(
      noteSetStatus(set({ approvedAt: t(5), latestPageAt: t(1), pagesAddedAt: t(7), voiceSummary: missing })),
    ).toBe("missing_voices")
  })

  it("is syncing while the upload runs, whatever else is true", () => {
    expect(noteSetStatus(set({ externalIngestStatus: "running", approvedAt: t(5) }))).toBe("syncing")
  })

  it("is synced after a sync that covers every page", () => {
    expect(
      noteSetStatus(set({ approvedAt: t(5), externalIngestStatus: "done", externalIngestedAt: t(6) })),
    ).toBe("synced")
    // Sets synced before approval existed stay synced.
    expect(noteSetStatus(set({ externalIngestStatus: "done", externalIngestedAt: t(6) }))).toBe("synced")
  })

  it("leaves synced when pages arrive after the sync, and needs a new approval", () => {
    const s = set({
      approvedAt: t(5),
      externalIngestStatus: "done",
      externalIngestedAt: t(6),
      pagesAddedAt: t(9),
      voiceSummary: missing,
    })
    expect(noteSetStatus(s)).toBe("missing_voices")
    expect(noteSetStatus({ ...s, approvedAt: t(10) })).toBe("approved")
  })

  it("stays approved after a failed sync so it can be retried", () => {
    const s = set({ approvedAt: t(5), externalIngestStatus: "failed" })
    expect(noteSetStatus(s)).toBe("approved")
    expect(noteSetStatusDetail(s, "approved")).toBe("forrige opplasting feilet")
  })
})

describe("noteSetStatusDetail", () => {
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
    expect(noteSetStatus(set({ voiceSummary: scoreOnly }))).toBe("voices_complete")
    expect(noteSetStatusDetail(set({ voiceSummary: scoreOnly }), "voices_complete")).toBe("kun partitur")
    expect(noteSetStatusDetail(set({ voiceSummary: scoreOnly }), "voices_complete", { voiceListShown: true })).toBe(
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
    expect(noteSetStatusDetail(set(), "voices_complete")).toBe("14 av 14 stemmer")
    expect(
      noteSetStatusDetail(set({ voiceSummary: { ...complete, hasOverview: false } }), "voices_complete"),
    ).toBe("ingen oversiktsside å sjekke mot")
    // The set's own page says it above the voice table instead.
    expect(
      noteSetStatusDetail(set({ voiceSummary: { ...complete, hasOverview: false } }), "voices_complete", {
        voiceListShown: true,
      }),
    ).toBeNull()
    expect(noteSetStatusDetail(set({ voiceSummary: null }), "voices_complete")).toBeNull()
  })

  it("says nothing for the stages whose label is enough", () => {
    expect(noteSetStatusDetail(set(), "processing")).toBeNull()
    expect(noteSetStatusDetail(set({ approvedAt: t(1) }), "approved")).toBeNull()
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
    expect(unplacedPagesText(1)).toBe("1 side uten stemme")
    expect(unplacedPagesText(5)).toBe("5 sider uten stemme")
  })

  it("never changes the status, the detail or the sign-off", () => {
    const s = set({ voiceSummary: unplaced(5) })
    expect(noteSetStatus(s)).toBe("voices_complete")
    expect(noteSetStatusDetail(s, "voices_complete")).toBe("14 av 14 stemmer")
    expect(noteSetStatus(set({ voiceSummary: unplaced(5), approvedAt: t(5) }))).toBe("approved")
    expect(voicesIncomplete(unplaced(5))).toBe(false)
  })

  it("warns beside every status of an analyzed set", () => {
    const s = set({ voiceSummary: unplaced(5) })
    for (const status of ["missing_voices", "voices_complete", "approved", "syncing", "synced"] as const) {
      expect(noteSetStatusWarning(s, status)).toBe("5 sider uten stemme")
    }
    expect(noteSetStatusWarning(set({ voiceSummary: unplaced(1) }), "voices_complete")).toBe("1 side uten stemme")
  })

  it("stays quiet when the count is out of date, zero or not known", () => {
    const s = set({ voiceSummary: unplaced(5) })
    for (const status of ["collecting", "processing", "failed"] as const) {
      expect(noteSetStatusWarning(s, status)).toBeNull()
    }
    expect(noteSetStatusWarning(set({ voiceSummary: unplaced(0) }), "voices_complete")).toBeNull()
    // A summary stored before the count existed.
    expect(noteSetStatusWarning(set(), "voices_complete")).toBeNull()
    expect(noteSetStatusWarning(set({ voiceSummary: null }), "voices_complete")).toBeNull()
  })

  it("is carried from the live validation into the stored shape", () => {
    const live = { foundCount: 2, totalCount: 2, missingNames: [], shortNames: [], hasOverview: true }
    expect(summarizeVoices({ ...live, unplacedCount: 3 }).unplaced).toBe(3)
    expect(summarizeVoices({ ...live, unplacedCount: 0 }).unplaced).toBe(0)
    expect("unplaced" in summarizeVoices(live)).toBe(false)
  })
})

describe("contentChangedAt / approvalIsCurrent", () => {
  it("takes the newer of sorting and direct uploads", () => {
    expect(contentChangedAt(null, null)).toBeNull()
    expect(contentChangedAt(t(3), null)).toEqual(t(3))
    expect(contentChangedAt(null, t(4))).toEqual(t(4))
    expect(contentChangedAt(t(3), t(4))).toEqual(t(4))
    expect(contentChangedAt(t(5), t(4))).toEqual(t(5))
  })

  it("treats an approval as current until something changes after it", () => {
    expect(approvalIsCurrent({ approvedAt: null, pagesAddedAt: null, latestPageAt: null })).toBe(false)
    expect(approvalIsCurrent({ approvedAt: t(5), pagesAddedAt: null, latestPageAt: null })).toBe(true)
    expect(approvalIsCurrent({ approvedAt: t(5), pagesAddedAt: null, latestPageAt: t(5) })).toBe(true)
    expect(approvalIsCurrent({ approvedAt: t(5), pagesAddedAt: t(6), latestPageAt: t(1) })).toBe(false)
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
    expect(noteSetStatusHint("voices_complete", true)).toBe("Se over sidene og godkjenn notesettet.")
    expect(noteSetStatusHint("voices_complete", false)).toMatch(/^Ingen kjente mangler/)
  })

  it("keeps the stage's own hint for other stages", () => {
    expect(noteSetStatusHint("missing_voices", true)).toBe(NOTE_SET_STATUS_TEXT.missing_voices.hint)
  })
})
