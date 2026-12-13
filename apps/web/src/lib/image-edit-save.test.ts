import { describe, it, expect, vi } from "vitest"
import { saveImageEdit, type ImageEditActions } from "./image-edit-save"
import { IMAGE_EDIT_FIELDS, type ImageEdit } from "./image-edit-geometry"
import type { RenderedEdit } from "./image-edit-render"

const edit: ImageEdit = { rotation: 90, crop: null }
const rendered: RenderedEdit = {
  cleaned: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
  preview: new Blob([new Uint8Array([4])], { type: "image/webp" }),
  display: new Blob([new Uint8Array([9])], { type: "image/webp" }),
  size: { width: 3, height: 1 },
}

function actions(store: ImageEditActions["store"]) {
  return { store: vi.fn(store), apply: vi.fn<ImageEditActions["apply"]>(async () => {}) }
}

describe("saveImageEdit", () => {
  it("stores what the browser drew, and the server makes nothing", async () => {
    const a = actions(async () => ({ stored: true }))
    expect(await saveImageEdit("f1", edit, rendered, a)).toEqual({ madeBy: "browser" })
    expect(a.apply).not.toHaveBeenCalled()
    const form = a.store.mock.calls[0][0]
    expect(form.get(IMAGE_EDIT_FIELDS.fileId)).toBe("f1")
    expect(JSON.parse(String(form.get(IMAGE_EDIT_FIELDS.edit)))).toEqual(edit)
    expect((form.get(IMAGE_EDIT_FIELDS.cleaned) as Blob).size).toBe(3)
    expect((form.get(IMAGE_EDIT_FIELDS.preview) as Blob).size).toBe(1)
    expect(form.get(IMAGE_EDIT_FIELDS.base)).toBeNull()
  })

  it("sends the version of the page the editor drew from", async () => {
    const a = actions(async () => ({ stored: true }))
    await saveImageEdit("f1", edit, rendered, a, 1_700_000_000_123)
    expect(a.store.mock.calls[0][0].get(IMAGE_EDIT_FIELDS.base)).toBe("1700000000123")
  })

  it("has the server make the image when the browser could not draw it", async () => {
    const a = actions(async () => ({ stored: true }))
    expect(await saveImageEdit("f1", edit, "too-big", a)).toEqual({ madeBy: "server", reason: "too-big" })
    expect(a.store).not.toHaveBeenCalled()
    expect(a.apply).toHaveBeenCalledWith("f1", edit, "too-big")
  })

  it("has the server make the image when it refused the browser's", async () => {
    const a = actions(async () => ({ stored: false, reason: "wrong size" }))
    expect(await saveImageEdit("f1", edit, rendered, a)).toEqual({
      madeBy: "server",
      reason: "refused: wrong size",
    })
    expect(a.apply).toHaveBeenCalledWith("f1", edit, "refused: wrong size")
  })

  it("does not try again on a thrown error, which may come after the images were stored", async () => {
    const a = actions(async () => {
      throw new Error("network")
    })
    await expect(saveImageEdit("f1", edit, rendered, a)).rejects.toThrow("network")
    expect(a.apply).not.toHaveBeenCalled()
  })

  it("passes on the server's error when its own path fails too", async () => {
    const a = actions(async () => ({ stored: false, reason: "x" }))
    a.apply.mockRejectedValueOnce(new Error("locked"))
    await expect(saveImageEdit("f1", edit, rendered, a)).rejects.toThrow("locked")
  })
})
