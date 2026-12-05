import { describe, it, expect } from "vitest"
import sharp from "sharp"
import { detectWithTesseract } from "./tesseract.js"
import { hasTesseract } from "./which.js"

const tesseractAvailable = await hasTesseract()

/** A plain white page — enough to make tesseract spawn and run. */
async function blankPage(): Promise<Buffer> {
  return sharp({
    create: { width: 600, height: 800, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer()
}

describe.skipIf(!tesseractAvailable)("detectWithTesseract timeout", () => {
  it("rejects when the run exceeds timeoutMs (and the child is killed)", async () => {
    const buf = await blankPage()
    // 1ms is far shorter than tesseract's spawn+init, so the timer always wins.
    await expect(detectWithTesseract(buf, { timeoutMs: 1 })).rejects.toThrow(/timed out/i)
  })

  it("resolves normally with a generous timeout", async () => {
    const buf = await blankPage()
    const lines = await detectWithTesseract(buf, { timeoutMs: 30_000 })
    expect(Array.isArray(lines)).toBe(true)
  })

  it("resolves normally with no timeout set (back-compat)", async () => {
    const buf = await blankPage()
    const lines = await detectWithTesseract(buf)
    expect(Array.isArray(lines)).toBe(true)
  })
})
