import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { clean } from "./index.js"
import { enhanceScan, scanCorrection, scanCrop } from "./scan.js"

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

it("fills exposed scanner edges white without erasing marks inside the crop", async () => {
  const w = 2000, h = 2600
  const pixels = Buffer.alloc(w * h, 255)
  for (let y = 0; y < h; y++) {
    pixels.fill(0, y * w, y * w + 30)
    pixels.fill(0, (y + 1) * w - 30, (y + 1) * w)
  }
  // The bottom staff is wider. Both edges will move into view.
  for (let i = 0; i < 9; i++) {
    for (let k = 0; k < 5; k++) {
      const start = (250 + i * 250 + k * 16) * w
      const inset = 200 - i * 8
      for (let dy = 0; dy < 2; dy++) pixels.fill(135, start + dy * w + inset, start + (dy + 1) * w - inset)
    }
  }
  // A short fading edge should vanish. The separate pencil mark must stay.
  for (let y = 2200; y < 2300; y++) pixels.set([80, 120, 170, 220], y * w + 30)
  for (let y = 2280; y < 2290; y++) pixels.fill(100, y * w + 50, y * w + 60)
  const input = await sharp(pixels, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer()
  const result = await enhanceScan(input, [null, null, null], { left: 12, top: 0, width: 776, height: 1040 }, 800, 1040)
  const { data, info } = await sharp(result).grayscale().raw().toBuffer({ resolveWithObject: true })
  expect(info.width).toBe(1940)
  const row = (y: number) => data.subarray(y * info.width, (y + 1) * info.width)
  expect(row(2285).findIndex(v => v < 100)).toBeGreaterThan(65)
  expect(row(2285).findIndex(v => v < 100)).toBeLessThan(105)
  expect(row(2250).subarray(0, 78).every(v => v === 255)).toBe(true)
  expect(row(2250).subarray(-65).every(v => v === 255)).toBe(true)
})
