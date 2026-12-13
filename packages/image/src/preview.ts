import { getImageOps } from "./ops.js"

/**
 * The image as something a browser can show: a TIFF, which printers do send and
 * most browsers cannot draw, becomes a PNG. Everything else comes back untouched.
 */
export async function toBrowserImage(image: Buffer): Promise<Buffer> {
  const magic = image.subarray(0, 4).toString("hex")
  return magic === "49492a00" || magic === "4d4d002a" ? getImageOps().toPng(image) : image
}

/**
 * Generate a WebP preview image from a PNG buffer.
 * Resizes to the given max width while preserving aspect ratio.
 */
export async function generatePreview(
  pngBuffer: Buffer,
  maxWidth: number,
): Promise<Buffer> {
  return getImageOps().toWebp(pngBuffer, maxWidth)
}

/** How wide the lightbox's display image is at most: sharp on a retina tablet. */
export const DISPLAY_WIDTH = 1600
/** WebP quality of the display image (docs/spec/storage-and-database.md). */
export const DISPLAY_QUALITY = 85

/**
 * The display image: the cleaned page at screen size for the lightbox, so a
 * tablet does not load and decode a full scan (median 3474 px wide, 2.9 MB)
 * for every page it shows. Never enlarged.
 */
export async function generateDisplay(pngBuffer: Buffer): Promise<Buffer> {
  return getImageOps().toWebp(pngBuffer, DISPLAY_WIDTH, DISPLAY_QUALITY)
}
