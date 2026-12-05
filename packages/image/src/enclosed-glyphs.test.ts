import { describe, it, expect } from "vitest"
import { eraseLineRuns, findEnclosedGlyphCandidates, isEnclosedRegion } from "./enclosed-glyphs.js"

/** Blank white raster. */
function blank(width: number, height: number): Uint8Array {
  return new Uint8Array(width * height).fill(255)
}

/** Draw a ring (circle outline) of the given radius and stroke width. */
function drawRing(gray: Uint8Array, width: number, cx: number, cy: number, radius: number, stroke = 3): void {
  for (let y = cy - radius - stroke; y <= cy + radius + stroke; y++) {
    for (let x = cx - radius - stroke; x <= cx + radius + stroke; x++) {
      const d = Math.hypot(x - cx, y - cy)
      if (d >= radius - stroke / 2 && d <= radius + stroke / 2) gray[y * width + x] = 0
    }
  }
}

/** Draw a filled rectangle. */
function drawRect(gray: Uint8Array, width: number, left: number, top: number, w: number, h: number): void {
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) gray[y * width + x] = 0
  }
}

/** Draw a glyph-ish bar inside a position (stands in for a letter). */
function drawGlyph(gray: Uint8Array, width: number, cx: number, cy: number): void {
  drawRect(gray, width, cx - 2, cy - 8, 4, 16)
}

const W = 2000
const H = 1000

describe("eraseLineRuns", () => {
  it("erases staff lines but keeps frame-sized strokes", () => {
    const gray = blank(W, H)
    // a "staff line" across most of the page
    drawRect(gray, W, 100, 500, 1500, 2)
    // a ring that the line passes near
    drawRing(gray, W, 300, 300, 25)
    const cleaned = eraseLineRuns(gray, W, H)
    // line gone
    expect(cleaned[500 * W + 800]).toBe(255)
    // ring stroke intact (top of ring)
    expect(cleaned[(300 - 25) * W + 300]).toBe(0)
  })

  it("erases tall vertical runs (barlines)", () => {
    const gray = blank(W, H)
    drawRect(gray, W, 700, 200, 2, 100) // 10% of height
    const cleaned = eraseLineRuns(gray, W, H)
    expect(cleaned[250 * W + 700]).toBe(255)
  })

  it("does not mutate the input raster", () => {
    const gray = blank(W, H)
    drawRect(gray, W, 100, 500, 1500, 2)
    eraseLineRuns(gray, W, H)
    expect(gray[500 * W + 800]).toBe(0)
  })
})

describe("findEnclosedGlyphCandidates", () => {
  it("finds a ring with a glyph inside", () => {
    const gray = blank(W, H)
    drawRing(gray, W, 400, 300, 25)
    drawGlyph(gray, W, 400, 300)
    const candidates = findEnclosedGlyphCandidates(gray, W, H)
    expect(candidates).toHaveLength(1)
    expect(candidates[0].left).toBeGreaterThan(350)
    expect(candidates[0].left).toBeLessThan(400)
    expect(candidates[0].width).toBeGreaterThan(40)
    expect(candidates[0].width).toBeLessThan(70)
  })

  it("finds a ring whose frame touches a staff line", () => {
    const gray = blank(W, H)
    drawRect(gray, W, 50, 325, 1800, 2) // staff line tangent to the ring's bottom
    drawRing(gray, W, 400, 300, 25)
    drawGlyph(gray, W, 400, 300)
    const candidates = findEnclosedGlyphCandidates(gray, W, H)
    expect(candidates).toHaveLength(1)
  })

  it("rejects solid blobs (noteheads)", () => {
    const gray = blank(W, H)
    drawRect(gray, W, 400, 300, 50, 50)
    expect(findEnclosedGlyphCandidates(gray, W, H)).toHaveLength(0)
  })

  it("rejects open shapes (arcs)", () => {
    const gray = blank(W, H)
    // half ring: erase the right side after drawing
    drawRing(gray, W, 400, 300, 25)
    drawRect(gray, W, 400, 250, 60, 100)
    for (let y = 250; y < 350; y++) for (let x = 400; x < 460; x++) gray[y * W + x] = 255
    expect(findEnclosedGlyphCandidates(gray, W, H)).toHaveLength(0)
  })

  it("rejects frames far off the publisher size band", () => {
    const gray = blank(W, H)
    drawRing(gray, W, 400, 300, 8) // ~16px — below the minimum diameter
    drawRing(gray, W, 900, 400, 80) // ~160px — above the maximum
    expect(findEnclosedGlyphCandidates(gray, W, H)).toHaveLength(0)
  })

  it("returns candidates in reading order", () => {
    const gray = blank(W, H)
    drawRing(gray, W, 1200, 200, 25)
    drawRing(gray, W, 300, 600, 25)
    const candidates = findEnclosedGlyphCandidates(gray, W, H)
    expect(candidates).toHaveLength(2)
    expect(candidates[0].top).toBeLessThan(candidates[1].top)
  })
})

describe("isEnclosedRegion", () => {
  it("passes a region containing a complete ring and fails a sliced one", () => {
    const gray = blank(W, H)
    drawRing(gray, W, 400, 300, 25)
    const whole = { left: 370, top: 270, width: 60, height: 60 }
    const slicedOpen = { left: 395, top: 270, width: 60, height: 60 }
    expect(isEnclosedRegion(gray, W, whole)).toBe(true)
    expect(isEnclosedRegion(gray, W, slicedOpen)).toBe(false)
  })
})
