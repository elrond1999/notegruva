import { describe, it, expect } from "vitest"
import { readFile } from "node:fs/promises"
import path from "node:path"
import sharp from "sharp"
import { detectPhotoRegions, maskPhotoRegions } from "@notegruva/image"
import { hasFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

const FIXTURES_DIR = privateFixtures(path.resolve(import.meta.dirname, "fixtures"))
const photoCollageCover = path.join(FIXTURES_DIR, "cover-festtog-photos.png")

describe("detectPhotoRegions", () => {
  it("returns no regions for a blank white page", async () => {
    const buf = await sharp({
      create: { width: 800, height: 1000, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).png().toBuffer()

    const result = await detectPhotoRegions(buf)
    expect(result.regions).toEqual([])
    expect(result.coverage).toBe(0)
  })

  it("returns no regions for a grayscale image", async () => {
    const buf = await sharp({
      create: { width: 600, height: 800, channels: 3, background: { r: 128, g: 128, b: 128 } },
    })
      .grayscale()
      .png()
      .toBuffer()

    const result = await detectPhotoRegions(buf)
    expect(result.regions).toEqual([])
    expect(result.coverage).toBe(0)
  })

  it.skipIf(!hasFixtures(photoCollageCover))("detects multiple photo regions on a photo-collage cover", async () => {
    const buf = await readFile(photoCollageCover)

    const result = await detectPhotoRegions(buf)

    // The cover has a photo border with ~20+ photos. Detection clusters them
    // into a handful of bounding boxes, so we expect at least 5 regions.
    expect(result.regions.length).toBeGreaterThanOrEqual(5)

    // Photos should cover a meaningful share of the page (≥20%) — well above
    // the 8% auto-trigger threshold used by executeExtractStage.
    expect(result.coverage).toBeGreaterThan(0.2)

    // No region may overlap the central title bounding box. The festtog
    // cover's title and credits sit roughly at x=480..1320 (of 1800) and
    // y=1180..1560 (of 2576) — masking inside this band would erase the
    // exact text we want OCR to read.
    const w = result.pageWidth
    const h = result.pageHeight
    const titleLeft = w * 0.27
    const titleRight = w * 0.73
    const titleTop = h * 0.46
    const titleBottom = h * 0.60
    for (const r of result.regions) {
      const overlapsTitle =
        r.x < titleRight && r.x + r.width > titleLeft &&
        r.y < titleBottom && r.y + r.height > titleTop
      expect(overlapsTitle).toBe(false)
    }
  })
})

describe("maskPhotoRegions", () => {
  it("returns the original buffer unchanged when no regions are passed", async () => {
    const buf = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 200, g: 100, b: 100 } },
    }).png().toBuffer()

    const out = await maskPhotoRegions(buf, [])
    expect(out).toBe(buf)
  })

  it("paints regions white", async () => {
    const buf = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 200, g: 50, b: 50 } },
    }).png().toBuffer()

    const masked = await maskPhotoRegions(buf, [{ x: 10, y: 10, width: 50, height: 50 }])
    const { data, info } = await sharp(masked).removeAlpha().raw().toBuffer({ resolveWithObject: true })

    // Pixel at (30, 30) — inside the masked rectangle — should be white.
    const inside = (30 * info.width + 30) * info.channels
    expect(data[inside]).toBe(255)
    expect(data[inside + 1]).toBe(255)
    expect(data[inside + 2]).toBe(255)

    // Pixel at (80, 80) — outside the rectangle — should retain the red tint.
    const outside = (80 * info.width + 80) * info.channels
    expect(data[outside]).toBe(200)
    expect(data[outside + 1]).toBe(50)
    expect(data[outside + 2]).toBe(50)
  })
})
