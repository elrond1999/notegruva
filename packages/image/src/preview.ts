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
