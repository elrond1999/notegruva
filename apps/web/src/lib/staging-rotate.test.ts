import { describe, it, expect, vi } from "vitest"
import { rotatePages, type RotateDeps } from "./staging-rotate"
import type { RenderedEdit } from "./image-edit-render"
import { IMAGE_EDIT_FIELDS } from "./image-edit-geometry"

const rendered: RenderedEdit = {
  cleaned: new Blob([new Uint8Array([1])], { type: "image/png" }),
  preview: new Blob([new Uint8Array([2])], { type: "image/webp" }),
  display: new Blob([new Uint8Array([9])], { type: "image/webp" }),
  size: { width: 1, height: 1 },
}

function deps(over: Partial<RotateDeps> = {}) {
  return {
    render: vi.fn<RotateDeps["render"]>(async () => rendered),
    store: vi.fn<RotateDeps["store"]>(async () => ({ stored: true })),
    apply: vi.fn<RotateDeps["apply"]>(async () => {}),
    read: vi.fn<RotateDeps["read"]>(async (ids) => ({ queued: ids.length })),
    ...over,
  }
}

describe("rotatePages", () => {
  it("turns each page the same way, then has the turned pages read once", async () => {
    const render = vi.fn<RotateDeps["render"]>(async () => rendered)
    const d = deps({ render })
    const result = await rotatePages(
      [
        { id: "a", updatedAt: 1 },
        { id: "b", updatedAt: 2 },
      ],
      180,
      d,
    )
    expect(result).toEqual({ turned: 2, failed: 0 })
    expect(render.mock.calls.map(([, edit]) => edit)).toEqual([
      { rotation: 180, crop: null },
      { rotation: 180, crop: null },
    ])
    expect(d.read).toHaveBeenCalledExactlyOnceWith(["a", "b"])
  })

  it("skips a page that fails and reads the rest", async () => {
    const d = deps({
      store: vi.fn<RotateDeps["store"]>(async (form) => {
        if (form.get(IMAGE_EDIT_FIELDS.fileId) === "a") throw new Error("offline")
        return { stored: true }
      }),
    })
    const result = await rotatePages(
      [
        { id: "a", updatedAt: 1 },
        { id: "b", updatedAt: 2 },
      ],
      90,
      d,
    )
    expect(result).toEqual({ turned: 1, failed: 1 })
    expect(d.read).toHaveBeenCalledExactlyOnceWith(["b"])
  })

  it("lets the server turn a page the browser could not draw", async () => {
    const d = deps({ render: vi.fn<RotateDeps["render"]>(async () => "too-big") })
    await rotatePages([{ id: "a", updatedAt: 1 }], 270, d)
    expect(d.apply).toHaveBeenCalledWith("a", { rotation: 270, crop: null }, "too-big")
    expect(d.read).toHaveBeenCalledWith(["a"])
  })
})
