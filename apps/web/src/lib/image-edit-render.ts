/**
 * Draws "Rediger bilde" in the browser at the stored image's full size, so
 * the web machine only stores what the browser made (docs/spec.md, *Image
 * edits*). The same drawing is shown in the lightbox until the stored copy
 * is in.
 *
 * Every way this can fail returns a reason instead of throwing; the caller
 * then has the server make the image the old way (`applyImageEdit`).
 */
import {
  DISPLAY_QUALITY,
  IMAGE_EDIT_FIELDS,
  MAX_CANVAS_PIXELS,
  MAX_DISPLAY_UPLOAD_BYTES,
  MAX_EDIT_UPLOAD_BYTES,
  MAX_PREVIEW_UPLOAD_BYTES,
  PREVIEW_QUALITY,
  displaySize,
  drawTransform,
  editRegion,
  previewSize,
  type Crop,
  type ImageEdit,
  type Size,
} from "@/lib/image-edit-geometry"

/** The 2D context calls the drawing uses. */
export type DrawContext = Pick<
  CanvasRenderingContext2D,
  "fillStyle" | "fillRect" | "translate" | "rotate" | "drawImage" | "imageSmoothingEnabled" | "imageSmoothingQuality"
>

/**
 * Draws the edit of `image` (`source` big) on a context the size of `region`:
 * white first, for the corners a turn leaves, then the image turned about the
 * turned frame's centre. Quarter turns land on whole pixels.
 */
export function drawEdit(
  ctx: DrawContext,
  image: CanvasImageSource,
  source: Size,
  edit: ImageEdit,
  region: Crop,
): void {
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, region.width, region.height)
  const t = drawTransform(source, edit, region)
  ctx.translate(t.translateX, t.translateY)
  ctx.rotate(t.radians)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(image, -source.width / 2, -source.height / 2)
}

export interface RenderedEdit {
  /** The edited page, PNG, full size (the stored "cleaned" image). */
  cleaned: Blob
  /** The 600 px preview: WebP, or PNG where the browser can not write WebP
   *  (Safari); the server turns that one into WebP. */
  preview: Blob
  /** The 1600 px display image for the lightbox, WebP or PNG like the preview. */
  display: Blob
  size: Size
}

/** Why the browser did not make the image. Each one sends the edit to the
 *  server's own path. */
export type RenderFailure =
  /** The image is not loaded, or has no size. */
  | "not-loaded"
  /** Over the canvas limit of the smallest browser (iOS Safari). */
  | "too-big"
  /** No 2D canvas. */
  | "no-canvas"
  /** The canvas would not give the image back: `toBlob` threw (a canvas
   *  tainted by an image from another origin) or gave nothing. */
  | "encode-failed"
  /** The PNG is bigger than the upload limit. */
  | "upload-too-big"
  /** The canvas came out see-through or white where the page has ink: the
   *  browser drew nothing and said nothing (iOS Safari past its canvas
   *  memory). Uploading it would replace the scan with a blank page. */
  | "draw-failed"

/** The darkest pixel's brightness (0 to 255), and whether any pixel is not
 *  fully opaque, of RGBA pixels. */
function inkAndHoles(pixels: Uint8ClampedArray): { darkest: number; holes: boolean } {
  let darkest = 255
  let holes = false
  for (let i = 0; i < pixels.length; i += 4) {
    const lum = (pixels[i] * 299 + pixels[i + 1] * 587 + pixels[i + 2] * 114) / 1000
    if (lum < darkest) darkest = lum
    if (pixels[i + 3] < 255) holes = true
  }
  return { darkest, holes }
}

/**
 * Whether a drawing failed without an error. The drawing starts with an
 * opaque white fill, so any see-through pixel means the canvas took nothing.
 * And when a small sample of the source has ink (darker than 245) but the
 * drawing is pure white, the image never landed. A crop that keeps only a
 * white margin reads as failed too; the server then makes that edit, which
 * is harmless.
 */
export function drawingFailed(drawing: Uint8ClampedArray, sourceSample: Uint8ClampedArray): boolean {
  const drawn = inkAndHoles(drawing)
  if (drawn.holes) return true
  return inkAndHoles(sourceSample).darkest < 245 && drawn.darkest >= 254
}

/** A 16 x 16 sample of the source's pixels. */
function sampleSource(image: CanvasImageSource): Uint8ClampedArray | null {
  const made = makeCanvas({ width: 16, height: 16 })
  if (!made) return null
  try {
    made.ctx.drawImage(image, 0, 0, 16, 16)
    return made.ctx.getImageData(0, 0, 16, 16).data
  } catch {
    return null
  } finally {
    freeCanvas(made.canvas)
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality)
    } catch {
      resolve(null)
    }
  })
}

function makeCanvas(size: Size): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext("2d")
  return ctx ? { canvas, ctx } : null
}

/** Gives a canvas's memory back at once. iOS Safari counts every live
 *  canvas against one small budget and fails the next one when it is full. */
function freeCanvas(canvas: HTMLCanvasElement | undefined): void {
  if (!canvas) return
  canvas.width = 0
  canvas.height = 0
}

/** Draws the edit of a loaded `<img>` at its full natural size, plus the
 *  display image and the preview. */
export async function renderImageEdit(
  image: HTMLImageElement,
  edit: ImageEdit,
): Promise<RenderedEdit | RenderFailure> {
  const source = { width: image.naturalWidth, height: image.naturalHeight }
  if (!image.complete || source.width <= 0 || source.height <= 0) return "not-loaded"
  const region = editRegion(source, edit)
  if (region.width * region.height > MAX_CANVAS_PIXELS) return "too-big"

  let full: HTMLCanvasElement | undefined
  let mid: HTMLCanvasElement | undefined
  let small: HTMLCanvasElement | undefined
  try {
    const made = makeCanvas(region)
    if (!made) return "no-canvas"
    full = made.canvas
    drawEdit(made.ctx, image, source, edit, region)
    const cleaned = await toBlob(full, "image/png")
    if (!cleaned || cleaned.type !== "image/png") return "encode-failed"
    if (cleaned.size > MAX_EDIT_UPLOAD_BYTES) return "upload-too-big"

    const d = displaySize(region)
    const madeMid = makeCanvas(d)
    if (!madeMid) return "no-canvas"
    mid = madeMid.canvas
    madeMid.ctx.imageSmoothingEnabled = true
    madeMid.ctx.imageSmoothingQuality = "high"
    madeMid.ctx.drawImage(full, 0, 0, d.width, d.height)
    // Its memory back before the next canvas: Safari's budget is small.
    freeCanvas(full)
    const display = await toSmallBlob(mid, DISPLAY_QUALITY, MAX_DISPLAY_UPLOAD_BYTES)
    if (!display) return "encode-failed"

    const p = previewSize(region)
    const madeSmall = makeCanvas(p)
    if (!madeSmall) return "no-canvas"
    small = madeSmall.canvas
    madeSmall.ctx.imageSmoothingEnabled = true
    madeSmall.ctx.imageSmoothingQuality = "high"
    madeSmall.ctx.drawImage(mid, 0, 0, p.width, p.height)
    const preview = await toSmallBlob(small, PREVIEW_QUALITY, MAX_PREVIEW_UPLOAD_BYTES)
    if (!preview) return "encode-failed"
    const sample = sampleSource(image)
    let drawn: Uint8ClampedArray
    try {
      drawn = madeSmall.ctx.getImageData(0, 0, p.width, p.height).data
    } catch {
      return "encode-failed"
    }
    if (!sample || drawingFailed(drawn, sample)) return "draw-failed"
    return { cleaned, preview, display, size: { width: region.width, height: region.height } }
  } finally {
    freeCanvas(full)
    freeCanvas(mid)
    freeCanvas(small)
  }
}

/** A small image as WebP, or as PNG where the browser can not write WebP
 *  (Safari quietly writes PNG instead). Null when it fails or is over `max`. */
async function toSmallBlob(canvas: HTMLCanvasElement, quality: number, max: number): Promise<Blob | null> {
  let blob = await toBlob(canvas, "image/webp", quality)
  if (blob && blob.type !== "image/webp") blob = await toBlob(canvas, "image/png")
  return blob && blob.size <= max ? blob : null
}

/** The form `storeImageEdit` reads. */
export function imageEditForm(
  fileId: string,
  edit: ImageEdit,
  rendered: RenderedEdit,
  base: number | null | undefined,
): FormData {
  const form = new FormData()
  form.set(IMAGE_EDIT_FIELDS.fileId, fileId)
  if (base != null) form.set(IMAGE_EDIT_FIELDS.base, String(base))
  form.set(IMAGE_EDIT_FIELDS.edit, JSON.stringify(edit))
  form.set(IMAGE_EDIT_FIELDS.cleaned, rendered.cleaned, "cleaned.png")
  form.set(
    IMAGE_EDIT_FIELDS.preview,
    rendered.preview,
    rendered.preview.type === "image/webp" ? "preview.webp" : "preview.png",
  )
  form.set(
    IMAGE_EDIT_FIELDS.display,
    rendered.display,
    rendered.display.type === "image/webp" ? "display.webp" : "display.png",
  )
  return form
}
