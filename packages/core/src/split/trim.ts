/**
 * Inner-edge trim for split slices.
 *
 * After a multi-voice page is sliced, each piece carries half of the
 * inter-voice white valley on the side it was cut from. Outer edges
 * (top of the first slice, bottom of the last slice) are already at
 * content boundaries because the page-level clean stage cropped them
 * before the splitter ran.
 *
 * trimSliceVerticalWhitespace finds the first and last rows with ink
 * and re-extracts the slice tightened to those rows (with the same
 * uniform padding the page-level crop uses). Outer edges that were
 * already tight stay tight; inner edges shrink down to padding.
 *
 * Left/right are intentionally not retrimmed — they were already cropped
 * at the page level and the splitter does not change horizontal extent.
 */
import sharp from "sharp"
import { computeCropWithProfiles } from "../clean/crop.js"

/** Analysis width for the projection; matches clean's ANALYSIS_WIDTH. */
const ANALYSIS_WIDTH = 800

export async function trimSliceVerticalWhitespace(buffer: Buffer): Promise<Buffer> {
  const meta = await sharp(buffer).metadata()
  const w = meta.width ?? 0
  const h = meta.height ?? 0
  if (w === 0 || h === 0) return buffer

  const scale = Math.min(1, ANALYSIS_WIDTH / w)
  const aw = Math.max(1, Math.round(w * scale))
  const ah = Math.max(1, Math.round(h * scale))

  const grayBuf = await sharp(buffer)
    .resize(aw, ah, { fit: "fill" })
    .grayscale()
    .raw()
    .toBuffer()
  const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

  const { crop } = computeCropWithProfiles(gray, aw, ah)

  const fullTop = Math.max(0, Math.round(crop.top / scale))
  const fullBottom = Math.min(h, Math.round((crop.top + crop.height) / scale))
  const fullHeight = Math.max(1, fullBottom - fullTop)

  if (fullTop === 0 && fullHeight >= h) return buffer

  return await sharp(buffer)
    .extract({ left: 0, top: fullTop, width: w, height: fullHeight })
    .png()
    .toBuffer()
}
