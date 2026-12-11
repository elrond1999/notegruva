import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { clean } from "./index.js"
import { scanCorrection, scanCrop } from "./scan.js"

const width = 800, height = 1100

function sheet(ink: number) {
  const pixels = Buffer.alloc(width * height, 255)
  for (let x = 70; x < width - 70; x++) {
    const bend = Math.round(9 * ((x - 400) / 320) ** 2)
    for (let y = 150; y < 1000; y += 100) {
      for (let line = 0; line < 5; line++) {
        pixels[(y + line * 7 - bend) * width + x] = ink
      }
    }
  }
  return pixels
}

describe("faint music scans", () => {
  it("leaves crisp scores, blank pages and unstructured gray patches alone", () => {
    expect(scanCorrection(sheet(0), width, height)).toBeNull()
    const blank = Buffer.alloc(width * height, 255)
    expect(scanCorrection(blank, width, height)).toBeNull()
    for (let y = 100; y < 900; y++) blank.fill(165, y * width + 300, y * width + 420)
    expect(scanCorrection(blank, width, height)).toBeNull()
  })

  it("keeps color artwork even when it contains a repeated line pattern", async () => {
    const pixels = sheet(155)
    const rgb = Buffer.alloc(width * height * 3, 255)
    for (let i = 0; i < pixels.length; i++) {
      if (pixels[i] < 255) rgb[i * 3 + 1] = 110
    }
    const input = await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer()
    const result = await clean(input, { detectRehearsalMarks: false })
    expect((await sharp(result.outputBuffer).metadata()).channels).toBe(3)
  })

  it("removes the scanner border without trimming isolated marginal ink", () => {
    const pixels = sheet(150)
    for (let y = 0; y < height; y++) pixels.fill(0, y * width, y * width + 8)
    pixels[200 * width + 10] = 120
    pixels[510 * width + width - 2] = 120
    expect(scanCrop(pixels, width, height)).toEqual({ left: 8, top: 0, width: 792, height })
  })

  it("darkens and straightens a bowed staff while retaining the full page", async () => {
    const pixels = sheet(155)
    const input = await sharp(pixels, { raw: { width, height, channels: 1 } }).png().toBuffer()
    const result = await clean(input, { detectRehearsalMarks: false })
    const { data, info } = await sharp(result.outputBuffer).grayscale().raw().toBuffer({ resolveWithObject: true })
    expect(info.width).toBe(width)
    expect(info.height).toBe(height)
    for (const x of [100, 400, 700]) {
      const line = [549, 550, 551].map(y => data[y * width + x])
      expect(Math.min(...line)).toBeLessThan(100)
      expect(data[540 * width + x]).toBeGreaterThan(245)
    }
  })
})
