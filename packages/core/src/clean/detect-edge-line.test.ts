import { describe, expect, it } from "vitest"
import { computeCrop, PADDING } from "./crop.js"
import { trimEdgeLines } from "./detect-edge-line.js"
import type { CropBox } from "./types.js"

const W = 800
const H = 1100
/** The printed area of the test page. */
const CONTENT = { left: 150, top: 100, right: 650, bottom: 900 }

type Draw = (set: (x: number, y: number) => void) => void

/** A white page with a solid printed area, plus whatever `draw` adds. */
function page(draw?: Draw): { gray: Uint8Array; crop: CropBox } {
  const gray = new Uint8Array(W * H).fill(255)
  for (let y = CONTENT.top; y < CONTENT.bottom; y++) {
    gray.fill(0, y * W + CONTENT.left, y * W + CONTENT.right)
  }
  draw?.((x, y) => {
    if (x >= 0 && x < W && y >= 0 && y < H) gray[y * W + Math.round(x)] = 60
  })
  return { gray, crop: computeCrop(gray, W, H) }
}

/**
 * A hairline (two rows deep, as a scanned one is at analysis size) from x0 to
 * x1 that starts at row y and drops `slant` rows on the way.
 */
function hairline(x0: number, x1: number, y: number, slant = 0): Draw {
  return (set) => {
    for (let x = x0; x <= x1; x++) {
      const at = Math.round(y + (slant * (x - x0)) / (x1 - x0))
      set(x, at)
      set(x, at + 1)
    }
  }
}

const bottomOf = (crop: CropBox) => crop.top + crop.height
const rightOf = (crop: CropBox) => crop.left + crop.width

describe("trimEdgeLines", () => {
  it("leaves a page without a line alone", () => {
    const { gray, crop } = page()
    expect(trimEdgeLines(gray, W, H, crop)).toEqual(crop)
  })

  it("cuts a paper edge that runs under the whole page", () => {
    const { gray, crop } = page(hairline(130, 670, 940))
    expect(bottomOf(crop)).toBeGreaterThan(940)
    const trimmed = trimEdgeLines(gray, W, H, crop)
    expect(bottomOf(trimmed)).toBe(CONTENT.bottom + PADDING)
    expect({ ...trimmed, height: 0 }).toEqual({ ...crop, height: 0 })
  })

  it("cuts a slanted paper edge that shows under part of the page only", () => {
    // From the sheet's corner, left of the print, to a third of the way in.
    const { gray, crop } = page(hairline(130, 320, 932, 6))
    const trimmed = trimEdgeLines(gray, W, H, crop)
    expect(bottomOf(trimmed)).toBe(CONTENT.bottom + PADDING)
  })

  it("cuts just inside a line that is closer than the padding", () => {
    const { gray, crop } = page(hairline(130, 670, 915))
    const trimmed = trimEdgeLines(gray, W, H, crop)
    expect(bottomOf(trimmed)).toBe(915)
  })

  it("cuts a paper edge beside the page", () => {
    const { gray, crop } = page((set) => {
      for (let y = 80; y <= 920; y++) {
        set(690, y)
        set(691, y)
      }
    })
    expect(rightOf(crop)).toBeGreaterThan(690)
    const trimmed = trimEdgeLines(gray, W, H, crop)
    expect(rightOf(trimmed)).toBe(CONTENT.right + PADDING)
  })

  it("keeps a short line that stays inside the width of the print", () => {
    // A pedal line or an ending bracket: music, not paper.
    const { gray, crop } = page(hairline(250, 450, 930))
    expect(bottomOf(crop)).toBeGreaterThan(930)
    expect(trimEdgeLines(gray, W, H, crop)).toEqual(crop)
  })

  it("keeps a line that touches the content", () => {
    const { gray, crop } = page(hairline(130, 670, 903))
    expect(bottomOf(crop)).toBeGreaterThan(903)
    expect(trimEdgeLines(gray, W, H, crop)).toEqual(crop)
  })

  it("keeps a hairpin", () => {
    const { gray, crop } = page((set) => {
      hairline(130, 670, 930, 8)(set)
      hairline(130, 670, 930, -8)(set)
    })
    expect(bottomOf(crop)).toBeGreaterThan(930)
    expect(trimEdgeLines(gray, W, H, crop)).toEqual(crop)
  })

  it("keeps a line of text", () => {
    const { gray, crop } = page((set) => {
      // Words: strokes of mixed depth with gaps between them.
      for (let x = 130; x <= 670; x++) {
        if (x % 9 < 3) continue
        const depth = x % 4 === 0 ? 6 : 2
        for (let d = 0; d < depth; d++) set(x, 930 + d)
      }
    })
    expect(bottomOf(crop)).toBeGreaterThan(930)
    expect(trimEdgeLines(gray, W, H, crop)).toEqual(crop)
  })

  it("keeps a frame drawn around the page", () => {
    const { gray, crop } = page((set) => {
      for (let x = 120; x <= 680; x++) {
        set(x, 70)
        set(x, 71)
        set(x, 940)
        set(x, 941)
      }
      for (let y = 70; y <= 940; y++) {
        set(120, y)
        set(121, y)
        set(680, y)
        set(681, y)
      }
    })
    expect(bottomOf(crop)).toBeGreaterThan(940)
    expect(trimEdgeLines(gray, W, H, crop)).toEqual(crop)
  })
})
