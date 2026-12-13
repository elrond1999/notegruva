/**
 * The server's checks on a "Rediger bilde" image the browser made
 * (`storeImageEdit`, docs/spec.md *Image edits*). Pure and cheap: it reads
 * the PNG and WebP headers, never decodes a pixel, so the web machine stays
 * free (docs/spec.md, *Fast requests on the web machine*).
 */
import {
  MAX_CANVAS_PIXELS,
  MAX_DISPLAY_UPLOAD_BYTES,
  MAX_EDIT_UPLOAD_BYTES,
  MAX_PREVIEW_UPLOAD_BYTES,
  displaySize,
  editOutputSize,
  previewSize,
  type Crop,
  type ImageEdit,
  type Size,
} from "@/lib/image-edit-geometry"

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** The IEND chunk every complete PNG ends with: length 0, type, CRC. */
const PNG_IEND = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]

function ascii(buf: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...buf.subarray(at, at + length))
}

function u32be(buf: Uint8Array, at: number): number {
  return ((buf[at] << 24) | (buf[at + 1] << 16) | (buf[at + 2] << 8) | buf[at + 3]) >>> 0
}

function u32le(buf: Uint8Array, at: number): number {
  return (buf[at] | (buf[at + 1] << 8) | (buf[at + 2] << 16) | (buf[at + 3] << 24)) >>> 0
}

function u24le(buf: Uint8Array, at: number): number {
  return buf[at] | (buf[at + 1] << 8) | (buf[at + 2] << 16)
}

/** A PNG's size from its header, or null when the bytes are not a PNG. With
 *  `complete`, the file must also end with its IEND chunk (not cut off). */
export function readPngSize(buf: Uint8Array, complete = true): Size | null {
  if (buf.length < 33) return null
  if (PNG_SIGNATURE.some((b, i) => buf[i] !== b)) return null
  if (u32be(buf, 8) !== 13 || ascii(buf, 12, 4) !== "IHDR") return null
  const width = u32be(buf, 16)
  const height = u32be(buf, 20)
  if (width === 0 || height === 0) return null
  if (complete) {
    const tail = buf.subarray(buf.length - PNG_IEND.length)
    if (PNG_IEND.some((b, i) => tail[i] !== b)) return null
  }
  return { width, height }
}

/** A WebP's size from its header (lossy, lossless or extended), or null when
 *  the bytes are not a whole WebP file. */
export function readWebpSize(buf: Uint8Array): Size | null {
  if (buf.length < 30) return null
  if (ascii(buf, 0, 4) !== "RIFF" || ascii(buf, 8, 4) !== "WEBP") return null
  // The RIFF size counts everything after its own 8 bytes.
  if (u32le(buf, 4) + 8 !== buf.length) return null
  const chunk = ascii(buf, 12, 4)
  if (chunk === "VP8X") {
    return { width: u24le(buf, 24) + 1, height: u24le(buf, 27) + 1 }
  }
  if (chunk === "VP8 ") {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null
    const width = (buf[26] | (buf[27] << 8)) & 0x3fff
    const height = (buf[28] | (buf[29] << 8)) & 0x3fff
    return width && height ? { width, height } : null
  }
  if (chunk === "VP8L") {
    if (buf[20] !== 0x2f) return null
    const bits = u32le(buf, 21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  return null
}

/** The largest value a crop or rotation may hold. Far past any scan; keeps
 *  junk numbers out of the stored manual action. */
const MAX_EDIT_NUMBER = 1_000_000

function finiteIn(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= MAX_EDIT_NUMBER
}

/** The edit from the form's JSON, or null when it is not a valid edit. */
export function parseImageEdit(json: unknown): ImageEdit | null {
  if (typeof json !== "string" || json.length > 1000) return null
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof value !== "object" || value === null) return null
  const { rotation, crop } = value as { rotation?: unknown; crop?: unknown }
  if (typeof rotation !== "number" || !Number.isFinite(rotation) || Math.abs(rotation) > 360) return null
  if (crop === null) return { rotation, crop: null }
  if (typeof crop !== "object") return null
  const { left, top, width, height } = crop as Record<keyof Crop, unknown>
  if (!finiteIn(left, 0) || !finiteIn(top, 0) || !finiteIn(width, 1) || !finiteIn(height, 1)) return null
  return { rotation, crop: { left, top, width, height } }
}

export type UploadCheck =
  | { ok: true; previewFormat: "webp" | "png"; displayFormat: "webp" | "png" }
  | { ok: false; reason: string }

/** A small image (preview or display) of exactly `expected` size, WebP or PNG. */
function checkSmall(
  name: string,
  bytes: Uint8Array,
  max: number,
  expected: Size,
): { ok: true; format: "webp" | "png" } | { ok: false; reason: string } {
  if (bytes.length === 0 || bytes.length > max) return { ok: false, reason: `${name} bytes ${bytes.length}` }
  const webp = readWebpSize(bytes)
  const got = webp ?? readPngSize(bytes)
  if (!got) return { ok: false, reason: `${name} is not a whole WebP or PNG` }
  if (got.width !== expected.width || got.height !== expected.height) {
    return {
      ok: false,
      reason: `${name} is ${got.width}x${got.height}, expected ${expected.width}x${expected.height}`,
    }
  }
  return { ok: true, format: webp ? "webp" : "png" }
}

/**
 * Whether the browser's images are what the edit of a `source`-sized image
 * gives: a whole PNG of exactly the edited size, and a WebP or PNG display
 * image and preview of exactly their sizes, all under the upload limits. The browser
 * works the sizes out with the same geometry, so any difference means it
 * drew something else (or a stale image), and the server makes the image
 * itself instead.
 */
export function checkImageEditUpload(input: {
  source: Size
  edit: ImageEdit
  cleaned: Uint8Array
  preview: Uint8Array
  display: Uint8Array
}): UploadCheck {
  const { source, edit, cleaned, preview, display } = input
  if (cleaned.length === 0 || cleaned.length > MAX_EDIT_UPLOAD_BYTES) {
    return { ok: false, reason: `cleaned bytes ${cleaned.length}` }
  }
  const expected = editOutputSize(source, edit)
  if (expected.width * expected.height > MAX_CANVAS_PIXELS) {
    return { ok: false, reason: "edit over the canvas limit" }
  }
  const got = readPngSize(cleaned)
  if (!got) return { ok: false, reason: "cleaned is not a whole PNG" }
  if (got.width !== expected.width || got.height !== expected.height) {
    return {
      ok: false,
      reason: `cleaned is ${got.width}x${got.height}, edit gives ${expected.width}x${expected.height}`,
    }
  }
  const previewCheck = checkSmall("preview", preview, MAX_PREVIEW_UPLOAD_BYTES, previewSize(expected))
  if (!previewCheck.ok) return previewCheck
  const displayCheck = checkSmall("display", display, MAX_DISPLAY_UPLOAD_BYTES, displaySize(expected))
  if (!displayCheck.ok) return displayCheck
  return { ok: true, previewFormat: previewCheck.format, displayFormat: displayCheck.format }
}
