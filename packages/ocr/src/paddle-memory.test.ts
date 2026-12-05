import { describe, it, expect } from "vitest"
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import sharp from "sharp"

// ppu-paddle-ocr decodes the page into a canvas with ppu-ocv and then draws
// from that full-page canvas: the detection resize and (without
// installBoxPixelCrop) every text-box crop. @napi-rs/canvas before 1.0.8
// (upstream PR #1325) copied the whole page canvas on each of those draws, and
// the copies piled up: a 400 DPI scan with 260 text boxes peaked at 8.4 GB on
// Linux and OOM-killed 8 GB workers (page TyKO_n8PdgBQu5z7K8uDv, 2026-11-09).
// ppu-ocv 3.1.0 asked for ^0.1.69. The lockfile now holds ppu-ocv 3.3.0, which
// asks for ^1.0.0, and pnpm-workspace.yaml keeps the canvas at ~1.0.13. These
// tests fail if an old canvas comes back either way. They use ppu-ocv's own
// crop, not installBoxPixelCrop, so they test the canvas itself.

// ppu-ocv is not our dependency; resolve it the way ppu-paddle-ocr does, so
// the test loads the same @napi-rs/canvas build the OCR uses.
const fromOcr = createRequire(import.meta.url)
const fromPaddle = createRequire(fromOcr.resolve("ppu-paddle-ocr"))
const ocvCanvasPath = fromPaddle.resolve("ppu-ocv/canvas")
const fromOcv = createRequire(ocvCanvasPath)

interface BBox {
  x0: number
  y0: number
  x1: number
  y1: number
}
interface PageCanvas {
  width: number
  height: number
  getContext(type: "2d"): { getImageData(x: number, y: number, w: number, h: number): unknown }
}
interface OcvCanvasModule {
  CanvasProcessor: { prepareCanvas(file: Buffer): Promise<PageCanvas> }
  CanvasToolkit: { getInstance(): { crop(options: { bbox: BBox; canvas: PageCanvas }): PageCanvas } }
}

function canvasVersion(): string {
  const pkgPath = join(dirname(fromOcv.resolve("@napi-rs/canvas")), "package.json")
  return (JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string }).version
}

describe("Paddle text-box crops", () => {
  it("load a @napi-rs/canvas that crops without copying the page (1.0.8 or newer)", () => {
    const [major, minor, patch] = canvasVersion().split(/[.-]/).map(Number)
    const atLeast108 = major > 1 || (major === 1 && (minor > 0 || patch >= 8))
    expect(atLeast108, `ppu-ocv loads @napi-rs/canvas ${canvasVersion()}`).toBe(true)
  })

  it("do not grow memory by a page per box", async () => {
    const ocv = (await import(pathToFileURL(ocvCanvasPath).href)) as OcvCanvasModule
    // 4000 x 4000 is 64 MB of RGBA, about a 400 DPI A4 page after cleaning.
    const png = await sharp({
      create: { width: 4000, height: 4000, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer()
    const page = await ocv.CanvasProcessor.prepareCanvas(png)
    const toolkit = ocv.CanvasToolkit.getInstance()

    const before = process.memoryUsage().rss
    for (let i = 0; i < 40; i++) {
      const box = { x0: i * 80, y0: i * 90, x1: i * 80 + 600, y1: i * 90 + 60 }
      const crop = toolkit.crop({ bbox: box, canvas: page })
      crop.getContext("2d").getImageData(0, 0, crop.width, crop.height)
    }
    const grown = process.memoryUsage().rss - before

    // Copying the page per crop grows about 40 x 64 MB = 2.5 GB.
    expect(grown).toBeLessThan(500e6)
  })
})
