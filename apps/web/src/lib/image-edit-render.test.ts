import { describe, it, expect } from "vitest"
import sharp from "sharp"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { drawEdit, drawingFailed, type DrawContext } from "./image-edit-render"
import {
  DISPLAY_QUALITY,
  DISPLAY_WIDTH,
  PREVIEW_WIDTH,
  displaySize,
  editOutputSize,
  editRegion,
  previewSize,
  rotatedSize,
  type ImageEdit,
  type Size,
} from "./image-edit-geometry"
import { checkImageEditUpload, readPngSize, readWebpSize } from "./image-edit-upload"

// The browser's drawing of an edit (`drawEdit`, run here on @napi-rs/canvas,
// the same 2D canvas API) against what sharp makes of it in
// `applyImageEdit`. The two must give the same size, and the page must sit in
// the same place, or the stored image would differ by the path it took.

/** A gray page with a red block in the top left corner and a blue one in the
 *  bottom right, so a wrong turn or a mirrored image shows. */
async function testPage(width: number, height: number): Promise<Buffer> {
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext("2d")
  ctx.fillStyle = "#808080"
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = "#ff0000"
  ctx.fillRect(0, 0, Math.round(width / 4), Math.round(height / 8))
  ctx.fillStyle = "#0000ff"
  ctx.fillRect(width - Math.round(width / 5), height - Math.round(height / 6), Math.round(width / 5), Math.round(height / 6))
  return canvas.encode("png")
}

/** `applyImageEdit`'s sharp pipeline. */
async function bySharp(png: Buffer, edit: ImageEdit): Promise<Buffer> {
  const meta = await sharp(png).metadata()
  let pipeline = sharp(png).rotate(edit.rotation, { background: { r: 255, g: 255, b: 255, alpha: 1 } })
  if (edit.crop) pipeline = pipeline.extract(editRegion({ width: meta.width ?? 0, height: meta.height ?? 0 }, edit))
  return pipeline.png().toBuffer()
}

/** The browser's drawing, encoded as the browser does it. */
async function byCanvas(
  png: Buffer,
  edit: ImageEdit,
): Promise<{ cleaned: Buffer; preview: Buffer; display: Buffer; source: Size }> {
  const image = await loadImage(png)
  const source = { width: image.width, height: image.height }
  const region = editRegion(source, edit)
  const canvas = createCanvas(region.width, region.height)
  drawEdit(
    canvas.getContext("2d") as unknown as DrawContext,
    image as unknown as CanvasImageSource,
    source,
    edit,
    region,
  )
  const d = displaySize(region)
  const mid = createCanvas(d.width, d.height)
  mid.getContext("2d").drawImage(canvas, 0, 0, d.width, d.height)
  const p = previewSize(region)
  const small = createCanvas(p.width, p.height)
  small.getContext("2d").drawImage(mid, 0, 0, p.width, p.height)
  return {
    cleaned: await canvas.encode("png"),
    preview: await small.encode("webp", 80),
    display: await mid.encode("webp", 85),
    source,
  }
}

interface Pixels {
  data: Buffer
  width: number
  height: number
}

async function pixels(png: Buffer): Promise<Pixels> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/** Mean of |a - b| over every channel of every pixel. */
function meanDiff(a: Pixels, b: Pixels): number {
  let sum = 0
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i])
  return sum / a.data.length
}

/** Where the pure red pixels are, on average. */
function redCentre(p: Pixels): { x: number; y: number } | null {
  let n = 0
  let sx = 0
  let sy = 0
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const i = (y * p.width + x) * 3
      if (p.data[i] > 200 && p.data[i + 1] < 60 && p.data[i + 2] < 60) {
        n++
        sx += x
        sy += y
      }
    }
  }
  return n ? { x: sx / n, y: sy / n } : null
}

const CASES: { name: string; size: [number, number]; edit: ImageEdit; maxMeanDiff: number }[] = [
  { name: "a quarter turn", size: [301, 427], edit: { rotation: 90, crop: null }, maxMeanDiff: 0.01 },
  { name: "a half turn", size: [301, 427], edit: { rotation: 180, crop: null }, maxMeanDiff: 0.01 },
  { name: "three quarters", size: [301, 427], edit: { rotation: 270, crop: null }, maxMeanDiff: 0.01 },
  {
    name: "a crop only",
    size: [300, 420],
    edit: { rotation: 0, crop: { left: 10.4, top: 20.6, width: 250.3, height: 380.2 } },
    maxMeanDiff: 0.01,
  },
  {
    name: "a quarter turn and a crop",
    size: [300, 420],
    edit: { rotation: 270, crop: { left: 30, top: 5, width: 360, height: 280 } },
    maxMeanDiff: 0.01,
  },
  // A small turn resamples every pixel, and the two smooth a little
  // differently along edges; the page must still be where sharp puts it.
  { name: "a small turn", size: [300, 420], edit: { rotation: 3.5, crop: null }, maxMeanDiff: 6 },
  {
    name: "a small turn back and a crop",
    size: [300, 420],
    edit: { rotation: 358, crop: { left: 12, top: 14, width: 280, height: 400 } },
    maxMeanDiff: 6,
  },
]

describe("the browser's drawing of an edit matches sharp's", () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const png = await testPage(...c.size)
      const fromSharp = await pixels(await bySharp(png, c.edit))
      const drawn = await byCanvas(png, c.edit)
      const fromCanvas = await pixels(drawn.cleaned)

      expect({ width: fromCanvas.width, height: fromCanvas.height }).toEqual({
        width: fromSharp.width,
        height: fromSharp.height,
      })
      expect(editOutputSize(drawn.source, c.edit)).toEqual({ width: fromSharp.width, height: fromSharp.height })
      expect(meanDiff(fromCanvas, fromSharp)).toBeLessThanOrEqual(c.maxMeanDiff)
      const a = redCentre(fromCanvas)
      const b = redCentre(fromSharp)
      expect(a).not.toBeNull()
      expect(Math.abs(a!.x - b!.x)).toBeLessThan(1.5)
      expect(Math.abs(a!.y - b!.y)).toBeLessThan(1.5)

      // And the server takes what the browser made.
      expect(
        checkImageEditUpload({
          source: drawn.source,
          edit: c.edit,
          cleaned: drawn.cleaned,
          preview: drawn.preview,
          display: drawn.display,
        }),
      ).toEqual({ ok: true, previewFormat: "webp", displayFormat: "webp" })
    })
  }
})

describe("geometry", () => {
  it("sizes a turned image as sharp does", async () => {
    for (const rotation of [0, 0.5, 1, 3.5, 10, 45, 90, 179.5, 270, 358, -2]) {
      const meta = await sharp(await sharp(await testPage(601, 803)).rotate(rotation).png().toBuffer()).metadata()
      expect(rotatedSize({ width: 601, height: 803 }, rotation)).toEqual({ width: meta.width, height: meta.height })
    }
  })

  it("keeps a crop that rounds past the edge inside the image", () => {
    // 0.5 rounds up, and so does 2510.02: 1 + 2510 would end a pixel past 2511.
    const region = editRegion({ width: 2480, height: 3508 }, {
      rotation: 0.5,
      crop: { left: 0.5, top: 0, width: 2510.02, height: 3529.51 },
    })
    expect(region.left + region.width).toBeLessThanOrEqual(2511)
    expect(region.top + region.height).toBeLessThanOrEqual(3530)
  })

  it("makes the preview 600 px wide, never wider than the page", () => {
    expect(previewSize({ width: 2480, height: 3508 })).toEqual({ width: PREVIEW_WIDTH, height: 849 })
    expect(previewSize({ width: 400, height: 500 })).toEqual({ width: 400, height: 500 })
  })

  it("makes the preview the size generatePreview makes", async () => {
    const { generatePreview } = await import("@notegruva/core/preview")
    for (const [w, h] of [[2480, 3508], [1001, 1413], [3508, 2480]] as const) {
      const webp = await generatePreview(await testPage(w, h), PREVIEW_WIDTH)
      expect(readWebpSize(webp)).toEqual(previewSize({ width: w, height: h }))
    }
  })

  it("makes the display image the size generateDisplay makes, with the same width and quality", async () => {
    const preview = await import("@notegruva/core/preview")
    expect(preview.DISPLAY_WIDTH).toBe(DISPLAY_WIDTH)
    expect(preview.DISPLAY_QUALITY / 100).toBe(DISPLAY_QUALITY)
    for (const [w, h] of [[3474, 4660], [1201, 1700], [4660, 3474]] as const) {
      const webp = await preview.generateDisplay(await testPage(w, h))
      expect(readWebpSize(webp)).toEqual(displaySize({ width: w, height: h }))
    }
  })
})

describe("header reads", () => {
  it("reads a PNG's size and refuses a cut-off one", async () => {
    const png = await testPage(40, 20)
    expect(readPngSize(png)).toEqual({ width: 40, height: 20 })
    expect(readPngSize(png.subarray(0, png.length - 1))).toBeNull()
    expect(readPngSize(png.subarray(0, 64), false)).toEqual({ width: 40, height: 20 })
  })

  it("reads lossy, lossless and extended WebP", async () => {
    const page = await testPage(123, 45)
    expect(readWebpSize(await sharp(page).webp({ quality: 80 }).toBuffer())).toEqual({ width: 123, height: 45 })
    expect(readWebpSize(await sharp(page).webp({ lossless: true }).toBuffer())).toEqual({ width: 123, height: 45 })
    const withAlpha = await sharp(page).ensureAlpha(0.5).webp({ quality: 80 }).toBuffer()
    expect(readWebpSize(withAlpha)).toEqual({ width: 123, height: 45 })
    expect(readWebpSize(page)).toBeNull()
  })
})

describe("drawingFailed", () => {
  const px = (...rgba: number[][]) => new Uint8ClampedArray(rgba.flat())
  const white = [255, 255, 255, 255]
  const ink = [20, 20, 20, 255]

  it("passes a drawing with ink", () => {
    expect(drawingFailed(px(white, ink), px(white, ink))).toBe(false)
  })
  it("fails a see-through drawing (the canvas took nothing)", () => {
    expect(drawingFailed(px(white, [0, 0, 0, 0]), px(white, ink))).toBe(true)
  })
  it("fails a white drawing of a page with ink", () => {
    expect(drawingFailed(px(white, white), px(white, ink))).toBe(true)
  })
  it("passes a white drawing of a white page", () => {
    expect(drawingFailed(px(white, white), px(white, [250, 250, 250, 255]))).toBe(false)
  })
})
