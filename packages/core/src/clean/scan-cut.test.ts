import { beforeEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"
import { detectWithTesseract } from "@notegruva/ocr"
import { detectScanCut, findScanCut } from "./scan-cut.js"

vi.mock("@notegruva/ocr", () => ({ detectWithTesseract: vi.fn() }))

const W = 1000
const H = 1300
/** 4 rows to a millimetre. */
const LONG_MM = 325
const copyrightLines = [
  { x: 205, y: 1248, w: 390, h: 9, text: "Copyright © 2001 Example Music" },
  { x: 190, y: 1280, w: 420, h: 9, text: "Published by Example Music Press" },
]

/** A white page with black boxes on it. */
function page(boxes: Array<{ x: number; y: number; w: number; h: number }>): Uint8Array {
  const gray = new Uint8Array(W * H).fill(255)
  for (const b of boxes) {
    for (let y = b.y; y < b.y + b.h; y++) gray.fill(0, y * W + b.x, y * W + b.x + b.w)
  }
  return gray
}

describe("findScanCut", () => {
  it("finds nothing on a blank page", () => {
    expect(findScanCut(page([]), W, H, LONG_MM)).toBeNull()
  })

  it("finds nothing when the music keeps a normal margin", () => {
    expect(findScanCut(page([{ x: 100, y: 100, w: 800, h: 1100 }]), W, H, LONG_MM)).toBeNull()
  })

  it("flags ink that starts in the white band by the bottom edge", () => {
    const gray = page([{ x: 100, y: 500, w: 800, h: H - 500 - 12 }])
    const cut = findScanCut(gray, W, H, LONG_MM)
    expect(cut?.edge).toBe("bottom")
    expect(cut?.gap).toBeCloseTo(12 / H, 3)
  })

  it("flags each edge, and names the closest when there are several", () => {
    expect(findScanCut(page([{ x: 100, y: 5, w: 800, h: 300 }]), W, H, LONG_MM)?.edge).toBe("top")
    expect(findScanCut(page([{ x: 3, y: 100, w: 300, h: 800 }]), W, H, LONG_MM)?.edge).toBe("left")
    expect(findScanCut(page([{ x: W - 303, y: 100, w: 300, h: 800 }]), W, H, LONG_MM)?.edge).toBe("right")
    const both = page([
      { x: 100, y: 10, w: 800, h: 100 },
      { x: 100, y: H - 5 - 100, w: 800, h: 100 },
    ])
    expect(findScanCut(both, W, H, LONG_MM)?.edge).toBe("bottom")
  })

  it("leaves a whole page alone whose print starts just past the scanner's band", () => {
    const at = (gap: number) => page([{ x: 100, y: gap, w: 800, h: 300 }])
    expect(findScanCut(at(12), W, H, LONG_MM)?.edge).toBe("top")
    expect(findScanCut(at(13), W, H, LONG_MM)).toBeNull()
  })

  it("measures the band on paper: the same pixels are cut on a small frame and whole on a large one", () => {
    const gray = page([{ x: 100, y: 12, w: 800, h: 300 }])
    expect(findScanCut(gray, W, H, 279.4)?.edge).toBe("top")
    expect(findScanCut(gray, W, H, 419.1)).toBeNull()
  })

  it("ignores specks of dust in the band", () => {
    expect(findScanCut(page([{ x: 400, y: 4, w: 3, h: 3 }]), W, H, LONG_MM)).toBeNull()
  })

  it("ignores a scanner border running the whole edge", () => {
    expect(findScanCut(page([{ x: 0, y: 0, w: W, h: 6 }]), W, H, LONG_MM)).toBeNull()
  })
})

describe("detectScanCut", () => {
  beforeEach(() => {
    vi.mocked(detectWithTesseract).mockReset().mockResolvedValue([])
  })

  function readCopyrightLines() {
    vi.mocked(detectWithTesseract).mockImplementationOnce(async (strip) => {
      const { height = 0 } = await sharp(strip).metadata()
      const offset = H - height
      return copyrightLines.map(({ x, y, w, h, text }) => ({
        text,
        mean: 1,
        box: [[x, y - offset], [x + w, y - offset], [x + w, y + h - offset], [x, y + h - offset]],
      }))
    })
  }

  it("ignores a copyright footer at the scan's left edge on a sideways page", async () => {
    const gray = page(copyrightLines)
    expect(findScanCut(gray, W, H, LONG_MM)?.edge).toBe("bottom")
    const rotated = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).rotate(90).png().toBuffer()
    readCopyrightLines()
    expect(await detectScanCut(rotated, LONG_MM)).toBeNull()
  })

  it("keeps a cut on the same edge outside the copyright text boxes", async () => {
    const gray = page([...copyrightLines, { x: 650, y: 1220, w: 210, h: 71 }])
    const png = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
    readCopyrightLines()
    expect(await detectScanCut(png, LONG_MM)).toEqual({ edge: "bottom", gap: 9 / H })
  })

  it("ignores a legible edge line with only descenders in the scanner band", async () => {
    const gray = page([
      ...Array.from({ length: 10 }, (_, i) => ({ x: 300 + i * 20, y: 1270, w: 12, h: 14 })),
      { x: 325, y: 1284, w: 12, h: 5 },
    ])
    const png = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
    vi.mocked(detectWithTesseract).mockResolvedValueOnce([{
      text: "Example Music",
      mean: 0.98,
      box: [[300, 42], [492, 42], [492, 61], [300, 61]],
    }])
    expect(await detectScanCut(png, LONG_MM)).toBeNull()
  })

  it.each([0, 90, 180, 270])("maps inverted text at %i degrees and preserves adjacent cuts", async rotation => {
    for (const cut of [false, true]) {
      const gray = page([
        ...Array.from({length:10}, (_,i)=>({x:300+i*20,y:1270,w:12,h:14})),
        {x:325,y:1284,w:12,h:5},
        ...(cut?[{x:600,y:1230,w:50,h:59}]:[]),
      ])
      const png = await sharp(gray,{raw:{width:W,height:H,channels:1}}).rotate(rotation).png().toBuffer()
      vi.mocked(detectWithTesseract).mockResolvedValueOnce([]).mockResolvedValueOnce([{
        text:"Example Music",mean:0.98,box:[[508,11],[700,11],[700,30],[508,30]],
      }])
      expect(!!await detectScanCut(png,LONG_MM)).toBe(cut)
    }
  })

  it("keeps a flat cutoff even when OCR reads the text fragment", async () => {
    const gray = page([{ x: 300, y: 1270, w: 200, h: 19 }])
    const png = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
    vi.mocked(detectWithTesseract).mockResolvedValueOnce([{
      text: "Example Music",
      mean: 0.98,
      box: [[300, 42], [492, 42], [492, 61], [300, 61]],
    }])
    expect(await detectScanCut(png, LONG_MM)).toEqual({ edge: "bottom", gap: 11 / H })
  })

  it("checks another edge after recognizing harmless text", async () => {
    const gray = page([...copyrightLines, { x: 400, y: 12, w: 70, h: 100 }])
    const png = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
    readCopyrightLines()
    expect(await detectScanCut(png, LONG_MM)).toEqual({ edge: "top", gap: 12 / H })
    expect(detectWithTesseract).toHaveBeenCalledTimes(3)
  })

  it("keeps the warning if footer OCR fails", async () => {
    const gray = page(copyrightLines)
    const png = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
    vi.mocked(detectWithTesseract).mockRejectedValueOnce(new Error("Tesseract unavailable"))
    expect(await detectScanCut(png, LONG_MM)).toEqual(findScanCut(gray, W, H, LONG_MM))
  })

  it("reads a real image, transparency included", async () => {
    const png = await sharp({ create: { width: 3400, height: 4400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([
        {
          input: await sharp({ create: { width: 2800, height: 400, channels: 3, background: "#000000" } }).png().toBuffer(),
          left: 300,
          top: 4400 - 47 - 400,
        },
      ])
      .png()
      .toBuffer()
    const cut = await detectScanCut(png, 279.4)
    expect(cut?.edge).toBe("bottom")
    expect(cut?.gap).toBeLessThan(0.012)
    expect(detectWithTesseract).not.toHaveBeenCalled()
  })
})

it("keeps an unverified curved border flagged", () => {
  const gray = page([{ x: 0, y: 0, w: 12, h: H }])
  for (let y = 0; y < 18; y++) gray.fill(0, y * W + 200, y * W + 720 - y * 25)
  expect(findScanCut(gray, W, H, LONG_MM)).not.toBeNull()
})
