import { describe, it, expect, vi, beforeEach } from "vitest"

// Pins that the page-level clean() does not detect rehearsal marks: letters
// are detected per voice slice in processCleanedAndStore, and an unsplit
// page's single slice is the same image, so detecting here too analysed
// every page twice (43 % of page work in the 2026-10-25 batch).
vi.mock("@notegruva/core/orient", () => ({
  orient: vi.fn(),
}))
vi.mock("@notegruva/core/clean", () => ({
  clean: vi.fn(),
}))
vi.mock("@notegruva/core/split", () => ({
  detectVerticalSplits: vi.fn(),
  trimSliceVerticalWhitespace: vi.fn(async (buf: Buffer) => buf),
}))

import { preparePageSlices } from "./prepare-page"
import { orient } from "@notegruva/core/orient"
import { clean } from "@notegruva/core/clean"
import { detectVerticalSplits } from "@notegruva/core/split"

const orientMock = vi.mocked(orient)
const cleanMock = vi.mocked(clean)
const splitMock = vi.mocked(detectVerticalSplits)

const page = Buffer.from("raw page")
const oriented = Buffer.from("oriented page")
const cleaned = Buffer.from("cleaned page")

const orientAnalysis = {
  corrected: false,
  correction: 0,
  skewDeg: 0,
  isBlank: false,
  imageType: "sheet",
  signals: {},
} as unknown as Awaited<ReturnType<typeof orient>>["analysis"]

const cleanAnalysis = {
  crop: { left: 0, top: 0, width: 10, height: 10 },
  isBlank: false,
  bleedZones: [],
  staffSystemCount: 4,
  hasFinalBarline: false,
  rehearsalMarks: null,
}

beforeEach(() => {
  orientMock.mockReset()
  cleanMock.mockReset()
  splitMock.mockReset()
  orientMock.mockResolvedValue({
    outputBuffer: oriented,
    analysis: orientAnalysis,
  } as unknown as Awaited<ReturnType<typeof orient>>)
  cleanMock.mockResolvedValue({ outputBuffer: cleaned, analysis: cleanAnalysis })
})

describe("preparePageSlices", () => {
  it("runs the page-level clean without rehearsal-mark detection", async () => {
    splitMock.mockResolvedValue({ split: false, parts: [], cuts: [] })

    const prepared = await preparePageSlices(page, "scan.png", (i) => `scan (del ${i + 1})`)

    expect(cleanMock).toHaveBeenCalledTimes(1)
    expect(cleanMock).toHaveBeenCalledWith(oriented, expect.objectContaining({ detectRehearsalMarks: false }))
    expect(prepared.cleanAnalysis.rehearsalMarks).toBeNull()
    expect(prepared.slices).toHaveLength(1)
    expect(prepared.slices[0].cleanedBuffer).toBe(cleaned)
  })

  it("still passes the page-level clean analysis through for split pages", async () => {
    const top = Buffer.from("top voice")
    const bottom = Buffer.from("bottom voice")
    splitMock.mockResolvedValue({
      split: true,
      parts: [{ buffer: top }, { buffer: bottom }],
      cuts: [120],
    } as unknown as Awaited<ReturnType<typeof detectVerticalSplits>>)

    const prepared = await preparePageSlices(page, "scan.png", (i) => `scan (del ${i + 1})`)

    expect(cleanMock).toHaveBeenCalledWith(oriented, expect.objectContaining({ detectRehearsalMarks: false }))
    expect(prepared.slices.map((s) => s.name)).toEqual(["scan (del 1)", "scan (del 2)"])
    expect(prepared.cleanAnalysis).toBe(cleanAnalysis)
  })
})
