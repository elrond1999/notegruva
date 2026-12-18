import { describe, expect, it } from "vitest"
import { PENCIL_ANALYSIS_WIDTH, measurePencil, pencilStrokePixels } from "./pencil.js"
import { getImageOps } from "./ops.js"

const W = 400
const H = 500

/** A white page with five black "staff lines", each with a grey edge as a
 *  scan gives printed ink. */
function printedPage(): Uint8Array {
  const gray = new Uint8Array(W * H).fill(250)
  for (let line = 0; line < 5; line++) {
    const y = 100 + line * 20
    for (let x = 40; x < W - 40; x++) {
      gray[(y - 1) * W + x] = 170
      gray[y * W + x] = 20
      gray[(y + 1) * W + x] = 170
    }
  }
  return gray
}

/** A light grey diagonal pencil line from (x, y), `length` pixels long. */
function drawPencil(gray: Uint8Array, x: number, y: number, length: number, shade = 160): void {
  for (let i = 0; i < length; i++) {
    gray[(y + i) * W + x + i] = shade
    gray[(y + i) * W + x + i + 1] = shade
  }
}

describe("pencilStrokePixels", () => {
  it("finds nothing on a clean printed page: the grey edge of print is not pencil", () => {
    expect(pencilStrokePixels(printedPage(), W, H)).toBe(0)
  })

  it("counts a pencil stroke away from the print", () => {
    const gray = printedPage()
    drawPencil(gray, 100, 250, 60)
    expect(pencilStrokePixels(gray, W, H)).toBe(120)
  })

  it("ignores specks of dust too small to be a stroke", () => {
    const gray = printedPage()
    for (let i = 0; i < 20; i++) gray[(300 + (i % 4) * 30) * W + 60 + i * 15] = 150
    expect(pencilStrokePixels(gray, W, H)).toBe(0)
  })

  it("ignores grey lighter than pencil (show-through from the back side)", () => {
    const gray = printedPage()
    drawPencil(gray, 100, 250, 60, 225)
    expect(pencilStrokePixels(gray, W, H)).toBe(0)
  })

  it("ignores grey at the scanner's edge", () => {
    const gray = printedPage()
    drawPencil(gray, 1, 300, 8)
    for (let y = 200; y < 400; y++) gray[y * W + 2] = 150
    expect(pencilStrokePixels(gray, W, H)).toBe(0)
  })
})

describe("measurePencil", () => {
  it("scales the page to the analysis width first", async () => {
    const gray = printedPage()
    drawPencil(gray, 100, 250, 60)
    const png = await getImageOps().fromGrayRaw({ data: gray, width: W, height: H })
    const measured = await measurePencil(png)
    // Scaled up by 1700/400, the stroke holds far more pixels.
    expect(measured).toBeGreaterThan(120 * (PENCIL_ANALYSIS_WIDTH / W))
    const clean = await getImageOps().fromGrayRaw({ data: printedPage(), width: W, height: H })
    expect(await measurePencil(clean)).toBe(0)
  })
})
