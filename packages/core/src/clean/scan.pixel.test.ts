import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { clean } from "./index.js"
import { enhanceScan, faintAtFullSize, scanCorrection, scanCrop } from "./scan.js"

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
  it("tells a crisp high-resolution scan from a faint one at full size", async () => {
    // At 4x the analysis width, thin black lines shrink to grey and pass the
    // faint test at 800 px; thick grey lines are faint at any size.
    const scale = 4, w = width * scale, h = height * scale
    const page = (ink: number, thickness: number) => {
      const pixels = Buffer.alloc(w * h, 255)
      for (let y = 150; y < 1000; y += 100) {
        for (let line = 0; line < 5; line++) {
          const top = (y + line * 7) * scale
          pixels.fill(ink, top * w + 70 * scale, (top + thickness - 1) * w + w - 70 * scale)
        }
      }
      return sharp(pixels, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer()
    }
    const crisp = await page(0, 1)
    const small = await sharp(crisp).resize(width, height, { fit: "fill" }).grayscale().raw().toBuffer()
    expect(scanCorrection(small, width, height)).not.toBeNull()
    expect(await faintAtFullSize(crisp, w, h)).toBe(false)
    expect(await faintAtFullSize(await page(155, scale), w, h)).toBe(true)
  })

  it("leaves crisp scores, blank pages and unstructured gray patches alone", () => {
    expect(scanCorrection(sheet(0), width, height)).toBeNull()
    const ruled = Buffer.alloc(width * height, 255)
    for (let y = 100; y < 950; y += 12) ruled.fill(155, y * width + 60, y * width + 740)
    expect(scanCorrection(ruled, width, height)).toBeNull()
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

it("keeps pencil strokes touching all four crop edges and clears a gradual fade", async () => {
  const pixels = Buffer.alloc(width * height, 255)
  const inset = 12
  for (let i = 500; i < 525; i++) {
    for (let d = 0; d < 3; d++) {
      pixels[i * width + inset + d] = 155
      pixels[i * width + width - 1 - inset - d] = 155
      pixels[(inset + d) * width + i] = 155
      pixels[(height - 1 - inset - d) * width + i] = 155
    }
    pixels.set([80, 120, 170, 220], (i + 50) * width + inset)
  }
  const input = await sharp(pixels, { raw: { width, height, channels: 1 } }).png().toBuffer()
  const crop = { left: inset, top: inset, width: width - 2 * inset, height: height - 2 * inset }
  const result = await enhanceScan(input, [null, null, null], crop, width, height)
  const { data, info } = await sharp(result).grayscale().raw().toBuffer({ resolveWithObject: true })
  const at = (x: number, y: number) => data[y * info.width + x]
  for (let i = 500 - inset; i < 525 - inset; i++) {
    for (let d = 0; d < 3; d++) {
      expect(at(d, i)).toBeLessThan(100)
      expect(at(info.width - 1 - d, i)).toBeLessThan(100)
      expect(at(i, d)).toBeLessThan(100)
      expect(at(i, info.height - 1 - d)).toBeLessThan(100)
    }
    for (let d = 0; d < 4; d++) expect(at(d, i + 50)).toBe(255)
  }
})
