import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"

// Pins where rehearsal-mark detection runs: clean() detects by default, and
// skips it when the caller detects per voice slice afterwards, so a page
// image is analysed once (apps/web's preparePageSlices passes false).
vi.mock("../orient/rehearsal-marks.js", () => ({
  detectRehearsalMarks: vi.fn(),
}))

import { clean } from "./index.js"
import { detectRehearsalMarks } from "../orient/rehearsal-marks.js"

const detectMock = vi.mocked(detectRehearsalMarks)

/** A small page with staff-like lines, so the blank check does not short-circuit. */
async function linedPage(): Promise<Buffer> {
  const width = 400
  const height = 300
  const pixels = new Uint8Array(width * height).fill(255)
  for (let y = 40; y < height - 40; y += 12) {
    for (let x = 30; x < width - 30; x++) pixels[y * width + x] = 0
  }
  return sharp(Buffer.from(pixels), { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer()
}

beforeEach(() => {
  detectMock.mockReset()
})

describe("clean() rehearsal-mark detection option", () => {
  it("detects rehearsal marks on the cleaned page by default", async () => {
    detectMock.mockResolvedValue({
      marks: [{ letter: "B", xFrac: 0.1, yFrac: 0.2, confidence: 0.9 }],
    })
    const result = await clean(await linedPage())
    expect(detectMock).toHaveBeenCalledTimes(1)
    expect(result.analysis.rehearsalMarks?.map((m) => m.letter)).toEqual(["B"])
  })

  it("skips detection and reports null (not analysed) when asked", async () => {
    const result = await clean(await linedPage(), { detectRehearsalMarks: false })
    expect(detectMock).not.toHaveBeenCalled()
    expect(result.analysis.rehearsalMarks).toBeNull()
    expect(result.analysis.isBlank).toBe(false)
  })

  it("keeps the [] vs null distinction when detection runs", async () => {
    detectMock.mockResolvedValueOnce({ marks: [] })
    const noLetters = await clean(await linedPage())
    expect(noLetters.analysis.rehearsalMarks).toEqual([])

    detectMock.mockResolvedValueOnce({ marks: null })
    const unknown = await clean(await linedPage())
    expect(unknown.analysis.rehearsalMarks).toBeNull()
  })
})
