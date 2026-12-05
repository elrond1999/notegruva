import { describe, it, expect } from "vitest"
import sharp from "sharp"
import { checkImageEditUpload, parseImageEdit } from "./image-edit-upload"
import { MAX_EDIT_UPLOAD_BYTES, type ImageEdit } from "./image-edit-geometry"

async function png(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#fff" } }).png().toBuffer()
}

async function webp(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#fff" } }).webp({ quality: 80 }).toBuffer()
}

const source = { width: 1000, height: 1400 }
const turn: ImageEdit = { rotation: 90, crop: null }

describe("checkImageEditUpload", () => {
  it("takes a PNG of the edited size and a preview of the preview's size", async () => {
    expect(
      checkImageEditUpload({ source, edit: turn, cleaned: await png(1400, 1000), preview: await webp(600, 429) }),
    ).toEqual({ ok: true, previewFormat: "webp" })
    // Safari writes the preview as PNG.
    expect(
      checkImageEditUpload({ source, edit: turn, cleaned: await png(1400, 1000), preview: await png(600, 429) }),
    ).toEqual({ ok: true, previewFormat: "png" })
  })

  it("refuses an image of another size (a drawing of a stale image, or not turned)", async () => {
    const check = checkImageEditUpload({
      source,
      edit: turn,
      cleaned: await png(1000, 1400),
      preview: await webp(600, 840),
    })
    expect(check.ok).toBe(false)
  })

  it("refuses a preview of the wrong size", async () => {
    const check = checkImageEditUpload({
      source,
      edit: turn,
      cleaned: await png(1400, 1000),
      preview: await webp(1400, 1000),
    })
    expect(check.ok).toBe(false)
  })

  it("refuses what is not a whole image", async () => {
    const cleaned = await png(1400, 1000)
    const preview = await webp(600, 429)
    const jpeg = await sharp({ create: { width: 1400, height: 1000, channels: 3, background: "#fff" } }).jpeg().toBuffer()
    expect(checkImageEditUpload({ source, edit: turn, cleaned: jpeg, preview }).ok).toBe(false)
    expect(checkImageEditUpload({ source, edit: turn, cleaned: cleaned.subarray(0, 100), preview }).ok).toBe(false)
    expect(checkImageEditUpload({ source, edit: turn, cleaned, preview: preview.subarray(0, 50) }).ok).toBe(false)
    expect(checkImageEditUpload({ source, edit: turn, cleaned: new Uint8Array(0), preview }).ok).toBe(false)
  })

  it("refuses an image over the upload limit", async () => {
    const big = new Uint8Array(MAX_EDIT_UPLOAD_BYTES + 1)
    expect(checkImageEditUpload({ source, edit: turn, cleaned: big, preview: await webp(600, 429) }).ok).toBe(false)
  })

  it("refuses an edit over the canvas limit, which the browser never draws", async () => {
    const huge = { width: 5000, height: 5000 }
    const check = checkImageEditUpload({
      source: huge,
      edit: { rotation: 0, crop: { left: 0, top: 0, width: 4500, height: 4500 } },
      cleaned: await png(4500, 4500),
      preview: await webp(600, 600),
    })
    expect(check.ok).toBe(false)
  })
})

describe("parseImageEdit", () => {
  it("reads a turn with or without a crop", () => {
    expect(parseImageEdit(JSON.stringify({ rotation: 90, crop: null }))).toEqual({ rotation: 90, crop: null })
    const crop = { left: 1.5, top: 0, width: 20, height: 30 }
    expect(parseImageEdit(JSON.stringify({ rotation: 3.5, crop }))).toEqual({ rotation: 3.5, crop })
  })

  it("refuses anything else", () => {
    for (const bad of [
      null,
      42,
      "not json",
      JSON.stringify([]),
      JSON.stringify({ crop: null }),
      JSON.stringify({ rotation: "90", crop: null }),
      JSON.stringify({ rotation: 1e9, crop: null }),
      JSON.stringify({ rotation: 0 }),
      JSON.stringify({ rotation: 0, crop: { left: -1, top: 0, width: 10, height: 10 } }),
      JSON.stringify({ rotation: 0, crop: { left: 0, top: 0, width: 0, height: 10 } }),
      JSON.stringify({ rotation: 0, crop: { left: 0, top: 0, width: 10 } }),
      "x".repeat(2000),
    ]) {
      expect(parseImageEdit(bad)).toBeNull()
    }
  })
})
