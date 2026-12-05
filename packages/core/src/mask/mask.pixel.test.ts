import { describe, it, expect, vi } from "vitest"
import sharp from "sharp"
import {
  coverLeftoverBands,
  coverRaster,
  findStaffCover,
  hasImageOkMark,
  maskSheetImage,
  stampPng,
  type Covered,
} from "./index.js"
import { rotateSheet, sidewaysSheet, syntheticSheet, type SyntheticSheet } from "./fixtures/synthetic-sheet.js"

// Each case searches a whole page several times: about a second alone, more
// when the other test files run beside it.
vi.setConfig({ testTimeout: 60_000 })

/** Share of the pixels of `layer` that the mask leaves visible. */
function visibleShare(layer: Uint8Array, mask: Uint8Array): number {
  let total = 0
  let visible = 0
  for (let i = 0; i < layer.length; i++) {
    if (layer[i] === 0) continue
    total++
    if (mask[i] === 0) visible++
  }
  return total === 0 ? 0 : visible / total
}

function coverOf(sheet: SyntheticSheet): { mask: Uint8Array; staves: number } {
  const covered = coverRaster(sheet.gray, sheet.width, sheet.height)
  if ("reason" in covered) throw new Error(`not covered: ${covered.reason}`)
  return { mask: covered.mask, staves: covered.staves }
}

describe("coverRaster", () => {
  it("hides every pixel of music on an upright page and keeps the text", () => {
    const sheet = syntheticSheet()
    const { mask, staves } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.98)
    expect(staves).toBeGreaterThanOrEqual(8)
  })

  it("does the same on a page lying on its side", () => {
    const sheet = sidewaysSheet(syntheticSheet())
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.98)
  })

  it.each([2, -4, 8])("hides the music on a page tilted %i degrees", (degrees) => {
    const sheet = rotateSheet(syntheticSheet(), degrees)
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.9)
  })

  // A strong rotation pushes the ends of some staves off the canvas. A stub
  // shorter than the shortest line (5% of the short side) is not read as a
  // line, so a few pixels at the very edge stay. That is the known limit.
  it.each([20, -35, 60])("hides the music on a page rotated %i degrees", (degrees) => {
    const sheet = rotateSheet(syntheticSheet(), degrees)
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBeLessThan(0.005)
    const { width, height } = sheet
    const inner = sheet.music.map((v, i) => {
      const x = i % width
      const y = (i - x) / width
      return v === 1 && Math.min(x, y, width - 1 - x, height - 1 - y) >= 60 ? 1 : 0
    })
    expect(visibleShare(inner, mask)).toBe(0)
  })

  it("hides faint staff lines", () => {
    const sheet = syntheticSheet({ lineInk: 195 })
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
  })

  it("hides very faint staff lines that only the eager search reads", () => {
    const sheet = syntheticSheet({ lineInk: 218 })
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
  })

  it("hides the music on a grey scan", () => {
    const sheet = syntheticSheet({ paper: 170, ink: 60 })
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.98)
  })

  it("hides the music on a small preview", () => {
    const sheet = syntheticSheet({ width: 600, height: 848 })
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.95)
  })

  it("hides a one-line percussion staff", () => {
    const sheet = syntheticSheet({ kind: "one-line" })
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBeLessThan(0.01)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.95)
  })

  it("leaves a page of text alone, apart from an underline", () => {
    const sheet = syntheticSheet({ kind: "text" })
    const { mask, staves } = coverOf(sheet)
    expect(staves).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.97)
    const covered = mask.reduce((n, v) => n + v, 0) / mask.length
    expect(covered).toBeLessThan(0.01)
  })

  it("leaves the text of a ruled table readable", () => {
    const sheet = syntheticSheet({ kind: "table" })
    const { mask, staves } = coverOf(sheet)
    expect(staves).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.97)
  })

  // The miss on a real page: markings between two staves joined them into
  // one stack of twelve lines, which was then thrown out as a table.
  it("covers two staves that lines between them join into one stack", () => {
    const sheet = syntheticSheet({ linesBetween: true })
    const { mask } = coverOf(sheet)
    expect(visibleShare(sheet.music, mask)).toBe(0)
    expect(visibleShare(sheet.text, mask)).toBeGreaterThan(0.98)
  })

  it("does not take a photo for a staff", () => {
    const sheet = syntheticSheet({ kind: "text", photo: true })
    const { staves } = coverOf(sheet)
    expect(staves).toBe(0)
  })

  it("finds nothing more when its own result is searched again", () => {
    const sheet = syntheticSheet()
    const { mask } = coverOf(sheet)
    const blanked = Uint8Array.from(sheet.gray)
    for (let i = 0; i < mask.length; i++) if (mask[i] === 1) blanked[i] = 255
    expect(findStaffCover(blanked, sheet.width, sheet.height, { sensitive: true }).staves).toBe(0)
  })
})

describe("maskSheetImage", () => {
  async function toPng(sheet: SyntheticSheet): Promise<Buffer> {
    return sharp(Buffer.from(sheet.gray), { raw: { width: sheet.width, height: sheet.height, channels: 1 } })
      .png()
      .toBuffer()
  }

  it("returns a marked PNG with the staves covered", async () => {
    const sheet = syntheticSheet()
    const result = await maskSheetImage(await toPng(sheet))
    expect(result.kind).toBe("masked")
    expect(result.staves).toBeGreaterThanOrEqual(8)
    expect(result.coveredShare).toBeGreaterThan(0.2)
    expect(hasImageOkMark(result.png)).toBe(true)
    const meta = await sharp(result.png).metadata()
    expect([meta.width, meta.height]).toEqual([sheet.width, sheet.height])
    // No music pixel kept its ink.
    const out = await sharp(result.png).grayscale().raw().toBuffer()
    let leaked = 0
    for (let i = 0; i < sheet.music.length; i++) if (sheet.music[i] === 1 && out[i] < 150) leaked++
    expect(leaked).toBe(0)
  })

  it("scales a large page down", async () => {
    const sheet = syntheticSheet({ width: 2600, height: 3676 })
    const result = await maskSheetImage(await toPng(sheet))
    expect(result.kind).toBe("masked")
    expect(Math.max(result.width, result.height)).toBe(2000)
  })

  it("draws the OCR lines and no scan when the image cannot be read", async () => {
    const result = await maskSheetImage(Buffer.from("not an image"), {
      lines: [{ text: "Festtog", height: 40, centerY: 90, centerX: 500 }],
      linesPageWidth: 1000,
      linesPageHeight: 1414,
    })
    expect(result.kind).toBe("text-only")
    expect(result.reason).toContain("could not be read")
    expect(hasImageOkMark(result.png)).toBe(true)
    expect((await sharp(result.png).metadata()).width).toBe(1000)
  })
})

describe("coverLeftoverBands", () => {
  // As if the search had missed every staff and only covered the staff lines
  // one by one: the lines are gone from the picture, the notes are not.
  function missed(sheet: SyntheticSheet): Covered {
    const lines = findStaffCover(sheet.gray, sheet.width, sheet.height).lines
    const none = new Uint8Array(sheet.gray.length)
    return {
      source: sheet.gray,
      gray: Uint8Array.from(sheet.gray),
      mask: Uint8Array.from(lines),
      // Nothing is blanked for the check: it sees the page as scanned.
      blankForChecks: none,
      width: sheet.width,
      height: sheet.height,
      staves: 0,
      coveredShare: 0,
    }
  }
  const noPhotos = (sheet: SyntheticSheet): Uint8Array => new Uint8Array(sheet.gray.length)

  // The pipeline's detector does not report every staff (a staff whose rows
  // are full of notes reads as one slab to it), so this is a second net under
  // the search, not the cover itself. What it reports is covered edge to edge.
  it("covers the bands the music detector reports, edge to edge", async () => {
    const sheet = syntheticSheet()
    const covered = missed(sheet)
    // Only the notes are left to see, the lines being most of the music's pixels.
    expect(visibleShare(sheet.music, covered.mask)).toBeGreaterThan(0.15)
    expect(await coverLeftoverBands(covered, noPhotos(sheet))).toBe(true)
    expect(visibleShare(sheet.music, covered.mask)).toBeLessThan(0.1)
    let painted = 0
    for (let i = 0; i < covered.mask.length; i++) if (covered.mask[i] === 1 && covered.gray[i] === 190) painted++
    expect(painted).toBe(covered.mask.reduce((n, v) => n + v, 0))
  })

  it("does the same on a page lying on its side", async () => {
    const sheet = sidewaysSheet(syntheticSheet())
    const covered = missed(sheet)
    expect(await coverLeftoverBands(covered, noPhotos(sheet))).toBe(true)
    expect(visibleShare(sheet.music, covered.mask)).toBeLessThan(0.1)
  })

  it("adds nothing to a page of text", async () => {
    const sheet = syntheticSheet({ kind: "text" })
    const covered = missed(sheet)
    const before = covered.mask.reduce((n, v) => n + v, 0)
    expect(await coverLeftoverBands(covered, noPhotos(sheet))).toBe(true)
    expect(covered.mask.reduce((n, v) => n + v, 0)).toBe(before)
  })
})

describe("stampPng", () => {
  it("adds the mark and leaves a PNG that still opens", async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } })
      .png()
      .toBuffer()
    expect(hasImageOkMark(png)).toBe(false)
    const stamped = stampPng(png, "masked")
    expect(hasImageOkMark(stamped)).toBe(true)
    expect((await sharp(stamped).metadata()).width).toBe(8)
  })

  it("refuses a file that is not a PNG", () => {
    expect(() => stampPng(Buffer.from("hello, this is not a png at all, not even close"), "masked")).toThrow()
  })
})
