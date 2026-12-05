import { describe, it, expect, vi, beforeEach } from "vitest"

// Mock both detection passes — these tests pin the orchestration policy:
// local-first, VLM only as fallback, and the [] / null distinction.
// (Recall coverage for the real local detector runs against live prod pages
// via scripts/eval-rehearsal-marks.mts.)
vi.mock("./rehearsal-local.js", () => ({
  detectRehearsalMarksLocal: vi.fn(),
}))
vi.mock("../vlm-tasks/index.js", () => ({
  detectRehearsalMarksWithVision: vi.fn(),
}))

import { detectRehearsalMarks } from "./rehearsal-marks.js"
import { detectRehearsalMarksLocal } from "./rehearsal-local.js"
import { detectRehearsalMarksWithVision } from "./../vlm-tasks/index.js"

const localMock = vi.mocked(detectRehearsalMarksLocal)
const visionMock = vi.mocked(detectRehearsalMarksWithVision)

const buf = Buffer.from("page")
const mark = (letter: string) => ({ letter, xFrac: 0.5, yFrac: 0.5, confidence: 0.9 })

beforeEach(() => {
  localMock.mockReset()
  visionMock.mockReset()
})

describe("detectRehearsalMarks orchestration", () => {
  it("returns local marks without calling the VLM", async () => {
    localMock.mockResolvedValue([mark("K"), mark("L")])
    const result = await detectRehearsalMarks(buf)
    expect(result.marks?.map((m) => m.letter)).toEqual(["K", "L"])
    expect(visionMock).not.toHaveBeenCalled()
  })

  it("falls back to the VLM when local finds nothing", async () => {
    localMock.mockResolvedValue([])
    visionMock.mockResolvedValue(["A", "B"])
    const result = await detectRehearsalMarks(buf)
    expect(result.marks?.map((m) => m.letter)).toEqual(["A", "B"])
  })

  it("falls back to the VLM when local detection fails", async () => {
    localMock.mockRejectedValue(new Error("ocr unavailable"))
    visionMock.mockResolvedValue(["C"])
    const result = await detectRehearsalMarks(buf)
    expect(result.marks?.map((m) => m.letter)).toEqual(["C"])
  })

  it("claims [] when local ran clean, found nothing, and no VLM is configured", async () => {
    localMock.mockResolvedValue([])
    visionMock.mockResolvedValue(null)
    const result = await detectRehearsalMarks(buf)
    expect(result.marks).toEqual([])
  })

  it("returns null marks (unknown) when local failed and no VLM is configured", async () => {
    localMock.mockRejectedValue(new Error("ocr unavailable"))
    visionMock.mockResolvedValue(null)
    const result = await detectRehearsalMarks(buf)
    expect(result.marks).toBeNull()
  })

  it("returns null marks (unknown) when local failed and the VLM call fails", async () => {
    localMock.mockRejectedValue(new Error("ocr unavailable"))
    visionMock.mockRejectedValue(new Error("429"))
    const result = await detectRehearsalMarks(buf)
    expect(result.marks).toBeNull()
  })

  it("claims [] when local ran clean and the VLM fallback fails", async () => {
    localMock.mockResolvedValue([])
    visionMock.mockRejectedValue(new Error("429"))
    const result = await detectRehearsalMarks(buf)
    expect(result.marks).toEqual([])
  })
})
