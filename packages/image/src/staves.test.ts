import { describe, expect, it } from "vitest"
import type { RawImage } from "./ops.js"
import { STAFF_ANALYSIS_WIDTH, detectStaves, measureStaffWidth, staffLineRow, staffWidth } from "./staves.js"

// Drawn pages, no scans: a white raster with staff lines and a few marks on
// it. Small enough to stay a fast test.
const WIDTH = STAFF_ANALYSIS_WIDTH
const HEIGHT = 1400
const PITCH = 20

function blank(height = HEIGHT): RawImage {
  return { data: new Uint8Array(WIDTH * height).fill(255), width: WIDTH, height }
}

function rect(g: RawImage, left: number, top: number, w: number, h: number): void {
  for (let y = Math.max(0, top); y < Math.min(g.height, top + h); y++) {
    for (let x = Math.max(0, left); x < Math.min(g.width, left + w); x++) g.data[y * g.width + x] = 0
  }
}

/** Five lines, two pixels thick, from `left` to `right`. `skew`: rows the line climbs over the page width. */
function staff(g: RawImage, top: number, left: number, right: number, opts: { skew?: number; lines?: number[] } = {}): void {
  for (const k of opts.lines ?? [0, 1, 2, 3, 4]) {
    for (let x = left; x < right; x++) {
      const y = Math.round(top + k * PITCH + ((opts.skew ?? 0) * x) / g.width)
      rect(g, x, y, 1, 2)
    }
  }
}

/** A barline and a few note heads with stems, so the staff is not bare. */
function music(g: RawImage, top: number, left: number, right: number): void {
  for (let x = left + 200; x < right - 40; x += 260) {
    rect(g, x, top, 3, 4 * PITCH + 2)
    rect(g, x + 80, top + 30, 22, 16)
    rect(g, x + 100, top - 30, 3, 70)
  }
}

describe("detectStaves", () => {
  it("finds each staff with its extent", () => {
    const g = blank()
    const tops = [200, 420, 640, 860, 1080]
    for (const top of tops) {
      staff(g, top, 150, 1850)
      music(g, top, 150, 1850)
    }
    const staves = detectStaves(g)
    expect(staves).toHaveLength(5)
    staves.forEach((s, i) => {
      expect(Math.abs(s.top - tops[i])).toBeLessThanOrEqual(2)
      expect(Math.abs(s.bottom - (tops[i] + 4 * PITCH))).toBeLessThanOrEqual(2)
      expect(s.pitch).toBeCloseTo(PITCH, 0)
      expect(Math.abs(s.left - 150)).toBeLessThanOrEqual(3)
      expect(Math.abs(s.right - 1849)).toBeLessThanOrEqual(3)
    })
  })

  it("finds nothing on a blank page or a page of text", () => {
    expect(detectStaves(blank())).toEqual([])
    const text = blank()
    // Rows of words: broken runs of ink, 28 px tall, 60 px apart.
    for (let y = 200; y < 1200; y += 60) for (let x = 200; x < 1800; x += 90) rect(text, x, y, 70, 28)
    expect(detectStaves(text)).toEqual([])
  })

  it("follows a staff that is not level", () => {
    const g = blank()
    staff(g, 300, 150, 1850, { skew: 12 })
    staff(g, 600, 150, 1850, { skew: 12 })
    const staves = detectStaves(g)
    expect(staves).toHaveLength(2)
    const [first] = staves
    // The top line climbs 12 rows over the page: the shift says so.
    expect(staffLineRow(first, 0, 1800) - staffLineRow(first, 0, 200)).toBeGreaterThanOrEqual(8)
    expect(Math.abs(first.left - 150)).toBeLessThanOrEqual(40)
    expect(Math.abs(first.right - 1849)).toBeLessThanOrEqual(40)
  })

  it("fills in the outer line of a staff that shows four", () => {
    const g = blank()
    staff(g, 300, 150, 1850)
    staff(g, 600, 150, 1850, { lines: [0, 1, 2, 3] })
    const staves = detectStaves(g)
    expect(staves).toHaveLength(2)
    expect(staves[1].lines).toHaveLength(5)
  })

  it("splits a row at a wide gap: a coda on the same row is its own staff", () => {
    const g = blank()
    staff(g, 300, 150, 1850)
    staff(g, 600, 150, 1100)
    staff(g, 600, 1300, 1850)
    const staves = detectStaves(g)
    expect(staves.map((s) => [Math.round(s.left / 10), Math.round(s.right / 10)])).toEqual([
      [15, 185],
      [15, 110],
      [130, 185],
    ])
  })

  it("drops a stub shorter than twelve line distances", () => {
    const g = blank()
    staff(g, 300, 150, 1850)
    // Long enough to be read as a line in the middle strip, too short to be a staff segment after the gap.
    staff(g, 600, 500, 1500)
    staff(g, 600, 1600, 1600 + 10 * PITCH)
    expect(detectStaves(g).map((s) => Math.round(s.right / 10))).toEqual([185, 150])
  })
})

describe("staffWidth", () => {
  it("is the median staff length as a share of the page", () => {
    const g = blank()
    staff(g, 200, 300, 1850) // a first staff indented under the part name
    staff(g, 420, 150, 1850)
    staff(g, 640, 150, 1850)
    const width = staffWidth(detectStaves(g), g.width)
    expect(width).not.toBeNull()
    expect(width as number).toBeCloseTo(1700 / WIDTH, 2)
  })

  it("takes the upper of the two middle staves", () => {
    const g = blank()
    staff(g, 200, 150, 1250)
    staff(g, 420, 150, 1850)
    expect(staffWidth(detectStaves(g), g.width) as number).toBeCloseTo(1700 / WIDTH, 2)
  })

  it("is null with no staves", () => {
    expect(staffWidth([], WIDTH)).toBeNull()
    expect(staffWidth(detectStaves(blank()), WIDTH)).toBeNull()
  })
})

describe("measureStaffWidth", () => {
  it("scales the page to the analysis width before it measures", async () => {
    // A page half as wide: the ops stand-in hands back the drawn raster at the width asked for.
    const drawn = blank()
    staff(drawn, 300, 150, 1850)
    staff(drawn, 600, 150, 1850)
    const asked: Array<[number | undefined, number | undefined]> = []
    const ops = {
      metadata: async () => ({ width: 1000, height: 700 }),
      grayscaleRaw: async (_: Buffer, w?: number, h?: number) => {
        asked.push([w, h])
        return drawn
      },
    }
    const width = await measureStaffWidth(Buffer.alloc(0), ops as never)
    expect(asked).toEqual([[STAFF_ANALYSIS_WIDTH, 1400]])
    expect(width as number).toBeCloseTo(0.85, 2)
  })

  it("is null for an image with no size", async () => {
    const ops = { metadata: async () => ({ width: 0, height: 0 }) }
    expect(await measureStaffWidth(Buffer.alloc(0), ops as never)).toBeNull()
  })
})
