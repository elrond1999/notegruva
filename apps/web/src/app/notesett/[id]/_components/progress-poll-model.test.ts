import { describe, expect, it } from "vitest"
import type { PageEntry } from "@/app/_components/types"
import type { FinishedPage } from "@/lib/note-set-progress"
import {
  PROGRESS_FAST_MS,
  PROGRESS_SLOW_MS,
  applyProgress,
  pagesToAsk,
  progressDelay,
  refreshReason,
  syncTrackedPages,
} from "./progress-poll-model"

const page = (id: string, cleanStatus: PageEntry["cleanStatus"], extra: Partial<PageEntry> = {}): PageEntry => ({
  id,
  name: id,
  jobId: "",
  cleanStatus,
  activeStage: null,
  ...extra,
})

const finished = (id: string, extra: Partial<FinishedPage> = {}): FinishedPage => ({
  id,
  status: "done",
  activeStage: null,
  cleanAnalysis: { rotation: 0 },
  errorMessage: null,
  duplicateOfId: null,
  ignoredAt: null,
  extract: { ocrText: "Trumpet 1" },
  pageCategory: "instrument",
  pageCategorySource: "auto",
  assignedInstrument: { name: "trumpet", key: "Bb", voice: 1 },
  assignedInstrumentSource: "auto",
  rescanRequestedAt: null,
  scanCut: null,
  pageApprovedAt: null,
  hasOriginal: true,
  updatedAt: 7,
  images: { preview: "https://signed/preview" },
  ...extra,
})

describe("progressDelay", () => {
  it("asks every 3 s for the first minute, then every 10 s", () => {
    expect(progressDelay(0)).toBe(PROGRESS_FAST_MS)
    expect(progressDelay(59_999)).toBe(PROGRESS_FAST_MS)
    expect(progressDelay(60_000)).toBe(PROGRESS_SLOW_MS)
    expect(PROGRESS_SLOW_MS).toBe(10_000)
  })
})

describe("pagesToAsk", () => {
  it("asks only about pages still being read, never about an upload placeholder", () => {
    const ids = pagesToAsk([
      page("a", "queued"),
      page("b", "cleaning"),
      page("c", "done"),
      page("d", "failed"),
      page("tmp-1", "queued"),
    ])
    expect(ids).toEqual(["a", "b"])
  })
})

describe("refreshReason", () => {
  const base = { knownPageCount: 10, serverPageCount: 10, uploading: false, lastPhase: "file_processing", phase: "file_processing", hasResult: false }

  it("does not render the page again on a plain tick", () => {
    expect(refreshReason(base)).toBeNull()
  })

  it("renders it again when pages were added", () => {
    expect(refreshReason({ ...base, serverPageCount: 12 })).toBe("pages")
  })

  it("leaves new pages to the upload while this tab uploads", () => {
    expect(refreshReason({ ...base, serverPageCount: 12, uploading: true })).toBeNull()
  })

  it("renders it again when the set moves to the next phase", () => {
    expect(refreshReason({ ...base, phase: "deduping" })).toBe("phase")
  })

  it("leaves a set that has a result alone while its analysis runs again", () => {
    expect(refreshReason({ ...base, hasResult: true, phase: "deduping" })).toBeNull()
    expect(refreshReason({ ...base, hasResult: true, serverPageCount: 9 })).toBe("pages")
  })

  it("leaves the end of the run to the completion handler", () => {
    expect(refreshReason({ ...base, lastPhase: "storing", phase: "done" })).toBeNull()
  })

  it("does not count the first answer as a phase change", () => {
    expect(refreshReason({ ...base, lastPhase: null, phase: "analyzing" })).toBeNull()
  })
})

describe("applyProgress", () => {
  it("moves a running page to the stage the server names", () => {
    const next = applyProgress(page("a", "queued"), { id: "a", status: "processing", activeStage: "extract" })
    expect(next.cleanStatus).toBe("cleaning")
    expect(next.activeStage).toBe("extract")
  })

  it("takes the whole row and the image links of a finished page", () => {
    const next = applyProgress(page("a", "cleaning"), finished("a", { duplicateOfId: "b" }))
    expect(next.cleanStatus).toBe("done")
    expect(next.duplicateOfId).toBe("b")
    expect(next.images?.preview).toBe("https://signed/preview")
    expect(next.updatedAt).toBe(7)
  })

  it("shows why a page failed", () => {
    const next = applyProgress(page("a", "cleaning"), finished("a", { status: "failed", errorMessage: null }))
    expect(next.cleanStatus).toBe("failed")
    expect(next.errorMessage).toBe("Ukjent feil")
  })
})

describe("syncTrackedPages", () => {
  it("lets the server's copy of a finished page win once the server has it finished", () => {
    const tracked = [page("a", "done"), page("b", "cleaning")]
    const server = [page("a", "done", { duplicateOfId: "x" }), page("b", "queued")]
    expect(syncTrackedPages(tracked, server).map((p) => p.id)).toEqual(["b"])
  })

  it("keeps a page the tab just sent back to be read while the server still shows it done", () => {
    const tracked = [page("a", "cleaning")]
    expect(syncTrackedPages(tracked, [page("a", "done")])).toBe(tracked)
  })

  it("starts tracking pages a split landed", () => {
    const tracked = [page("a", "cleaning")]
    const next = syncTrackedPages(tracked, [page("a", "queued"), page("b", "queued"), page("c", "done")])
    expect(next.map((p) => p.id)).toEqual(["a", "b"])
  })

  it("returns the same array when nothing changes", () => {
    const tracked = [page("a", "cleaning"), page("tmp-1", "queued")]
    expect(syncTrackedPages(tracked, [page("a", "queued")])).toBe(tracked)
  })
})
