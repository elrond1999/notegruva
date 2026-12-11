import { beforeEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"
import { detectWithTesseract } from "@notegruva/ocr"
import { detectScanCut, findScanCut } from "./scan-cut.js"

vi.mock("@notegruva/ocr", () => ({ detectWithTesseract: vi.fn() }))

const W = 1000
const H = 1300
const copyrightLines = [
  { x: 205, y: 1248, w: 390, h: 9, text: "Copyright © 2001 Example Music" },
  { x: 190, y: 1278, w: 420, h: 9, text: "Published by Example Music Press" },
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
    expect(findScanCut(page([]), W, H)).toBeNull()
  })

  it("finds nothing when the music keeps a normal margin", () => {
    expect(findScanCut(page([{ x: 100, y: 100, w: 800, h: 1100 }]), W, H)).toBeNull()
  })

  it("flags ink that starts in the white band by the bottom edge", () => {
    const gray = page([{ x: 100, y: 500, w: 800, h: H - 500 - 12 }])
    const cut = findScanCut(gray, W, H)
    expect(cut?.edge).toBe("bottom")
    expect(cut?.gap).toBeCloseTo(12 / H, 3)
  })

  it("flags each edge, and names the closest when there are several", () => {
    expect(findScanCut(page([{ x: 100, y: 5, w: 800, h: 300 }]), W, H)?.edge).toBe("top")
    expect(findScanCut(page([{ x: 3, y: 100, w: 300, h: 800 }]), W, H)?.edge).toBe("left")
    expect(findScanCut(page([{ x: W - 303, y: 100, w: 300, h: 800 }]), W, H)?.edge).toBe("right")
    const both = page([
      { x: 100, y: 10, w: 800, h: 100 },
      { x: 100, y: H - 5 - 100, w: 800, h: 100 },
    ])
    expect(findScanCut(both, W, H)?.edge).toBe("bottom")
  })

  it("ignores specks of dust in the band", () => {
    expect(findScanCut(page([{ x: 400, y: 4, w: 3, h: 3 }]), W, H)).toBeNull()
  })

  it("ignores a scanner border running the whole edge", () => {
    expect(findScanCut(page([{ x: 0, y: 0, w: W, h: 6 }]), W, H)).toBeNull()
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
    expect(findScanCut(gray, W, H)?.edge).toBe("bottom")
    const rotated = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).rotate(90).png().toBuffer()
    readCopyrightLines()
    expect(await detectScanCut(rotated)).toBeNull()
  })

  it("keeps a cut on the same edge outside the copyright text boxes", async () => {
    const gray = page([...copyrightLines, { x: 650, y: 1220, w: 210, h: 66 }])
    const png = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
    readCopyrightLines()
    expect(await detectScanCut(png)).toEqual({ edge: "bottom", gap: 14 / H })
  })

  it("keeps the warning if footer OCR fails", async () => {
    const gray = page(copyrightLines)
    const png = await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
    vi.mocked(detectWithTesseract).mockRejectedValueOnce(new Error("Tesseract unavailable"))
    expect(await detectScanCut(png)).toEqual(findScanCut(gray, W, H))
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
    const cut = await detectScanCut(png)
    expect(cut?.edge).toBe("bottom")
    expect(cut?.gap).toBeLessThan(0.014)
    expect(detectWithTesseract).not.toHaveBeenCalled()
  })
})
