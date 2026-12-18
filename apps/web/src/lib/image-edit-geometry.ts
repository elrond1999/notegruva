/**
 * The geometry of "Rediger bilde" (rotate, crop), shared by the browser that
 * draws the edit and the server that checks what the browser sent. Pure, no
 * imports, so the editor can use it without pulling server code into the
 * bundle (docs/spec.md, *Image edits*).
 *
 * The rules copy what sharp does in `applyImageEdit`: `rotate(angle)` turns
 * clockwise and grows the image to the rounded bounding box of the turned
 * page, centred, with white in the corners; `extract` then cuts the crop out
 * of that turned image at whole pixels.
 */

export interface Crop {
  left: number
  top: number
  width: number
  height: number
}

/** What the server needs to redo the edit on the stored image. `rotation` is
 *  in degrees, clockwise, like CSS `rotate(Xdeg)`. `crop` is in pixels of the
 *  turned image's bounding box, or null for the whole of it. */
export interface ImageEdit {
  rotation: number
  crop: Crop | null
}

export interface Size {
  width: number
  height: number
}

/** The 600 px preview `generatePreview` makes (WebP, quality 80, never wider
 *  than the image). */
export const PREVIEW_WIDTH = 600
export const PREVIEW_QUALITY = 0.8
/** The lightbox's display image (`generateDisplay` in @notegruva/image: WebP,
 *  quality 85, never wider than the image). Kept here too, since client code
 *  can not import the image package. */
export const DISPLAY_WIDTH = 1600
export const DISPLAY_QUALITY = 0.85

/**
 * The biggest canvas the browser draws on. iOS Safari refuses a canvas over
 * 16,777,216 pixels (4096 × 4096) and draws nothing on it, with no error, so
 * a bigger edit is left to the server.
 */
export const MAX_CANVAS_PIXELS = 16_000_000

/** The largest edited image the browser uploads. A 16 MP scan saved as PNG
 *  is about 5 to 30 MB; past this the server makes the image itself, and
 *  the server action's own body limit (50 MB, next.config.ts) is never hit. */
export const MAX_EDIT_UPLOAD_BYTES = 40 * 1024 * 1024
/** The largest preview the browser uploads (a 600 px wide page is well under). */
export const MAX_PREVIEW_UPLOAD_BYTES = 4 * 1024 * 1024
/** The largest display image the browser uploads. WebP is about 200 KB; the
 *  PNG Safari writes instead is a few MB. Room is left under the server
 *  action's 50 MB body limit beside the cleaned image and the preview. */
export const MAX_DISPLAY_UPLOAD_BYTES = 6 * 1024 * 1024

/** The form fields of a browser-made edit (`storeImageEdit`). */
export const IMAGE_EDIT_FIELDS = {
  fileId: "fileId",
  edit: "edit",
  cleaned: "cleaned",
  preview: "preview",
  display: "display",
  /** The page's `updatedAt` (ms) when the editor opened. */
  base: "base",
} as const

/** Degrees in [0, 360). */
export function normalizeRotation(deg: number): number {
  return ((deg % 360) + 360) % 360
}

/** The turned image's bounding box, before rounding (what the editor shows). */
export function rotatedBbox(width: number, height: number, deg: number): Size {
  const r = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  return { width: width * c + height * s, height: width * s + height * c }
}

/** The size sharp gives the turned image: the bounding box, rounded. A quarter
 *  turn is exact (no float noise from cos 90°). */
export function rotatedSize(source: Size, deg: number): Size {
  const angle = normalizeRotation(deg)
  if (angle === 0 || angle === 180) return { width: source.width, height: source.height }
  if (angle === 90 || angle === 270) return { width: source.height, height: source.width }
  const box = rotatedBbox(source.width, source.height, angle)
  return { width: Math.round(box.width), height: Math.round(box.height) }
}

/** The crop at whole pixels, as `applyImageEdit` hands it to sharp. */
export function pixelCrop(crop: Crop): Crop {
  return {
    left: Math.max(0, Math.round(crop.left)),
    top: Math.max(0, Math.round(crop.top)),
    width: Math.max(1, Math.round(crop.width)),
    height: Math.max(1, Math.round(crop.height)),
  }
}

/**
 * Where the edited image comes from in the turned frame: the whole turned
 * image, or the crop at whole pixels, kept inside the turned image. The
 * editor keeps the crop inside the unrounded box, so rounding the corner and
 * the size each up can stick out by a pixel; sharp would refuse that as "bad
 * extract area", so the crop gives up that pixel instead.
 */
export function editRegion(source: Size, edit: ImageEdit): Crop {
  const turned = rotatedSize(source, edit.rotation)
  if (!edit.crop) return { left: 0, top: 0, ...turned }
  const crop = pixelCrop(edit.crop)
  const left = Math.min(crop.left, turned.width - 1)
  const top = Math.min(crop.top, turned.height - 1)
  return {
    left,
    top,
    width: Math.min(crop.width, turned.width - left),
    height: Math.min(crop.height, turned.height - top),
  }
}

/** The edited image's size. */
export function editOutputSize(source: Size, edit: ImageEdit): Size {
  const { width, height } = editRegion(source, edit)
  return { width, height }
}

/** The preview's size for an image: `PREVIEW_WIDTH` wide, or as it is when
 *  narrower (sharp's `withoutEnlargement`). */
export function previewSize(image: Size, width: number = PREVIEW_WIDTH): Size {
  if (image.width <= width) return { width: image.width, height: image.height }
  return {
    width,
    height: Math.max(1, Math.round((image.height * width) / image.width)),
  }
}

/** The size of the display image `generateDisplay` makes from an image. */
export function displaySize(image: Size): Size {
  return previewSize(image, DISPLAY_WIDTH)
}

/**
 * The canvas transform that draws the source image so the turned frame's
 * `region` lands at (0, 0): move to the turned image's centre, less the
 * crop's corner, then turn. Using the rounded turned size and the whole-pixel
 * crop puts every pixel where sharp puts it.
 */
export function drawTransform(
  source: Size,
  edit: ImageEdit,
  region: Crop,
): { translateX: number; translateY: number; radians: number } {
  const turned = rotatedSize(source, edit.rotation)
  return {
    translateX: turned.width / 2 - region.left,
    translateY: turned.height / 2 - region.top,
    radians: (normalizeRotation(edit.rotation) * Math.PI) / 180,
  }
}
