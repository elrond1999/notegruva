/**
 * Saves a "Rediger bilde" edit: the image the browser drew when it could,
 * else the server makes it (docs/spec.md, *Image edits*).
 *
 * The server's path runs when:
 * - the browser did not draw the image (`RenderFailure`: no canvas, over the
 *   canvas limit, the canvas would not give the image back, a PNG over the
 *   upload limit), or
 * - `storeImageEdit` answered that it stored nothing (the images did not
 *   pass its checks, the page changed since the editor opened, or the
 *   stored image had no PNG header).
 *
 * It does not run when `storeImageEdit` throws. A throw can come after the
 * images were stored (the answer was lost on a bad connection), and the
 * server would then turn the already turned image a second time. A refusal
 * (no access, a set the sync holds) throws too, and would throw again. The
 * error is shown instead ("Kunne ikke lagre bildet").
 */
import type { ImageEdit } from "@/lib/image-edit-geometry"
import { imageEditForm, type RenderFailure, type RenderedEdit } from "@/lib/image-edit-render"

export interface ImageEditActions {
  store(form: FormData): Promise<{ stored: true } | { stored: false; reason: string }>
  apply(fileId: string, edit: ImageEdit, fallbackReason: string): Promise<void>
}

export type SavedBy = { madeBy: "browser" } | { madeBy: "server"; reason: string }

export async function saveImageEdit(
  fileId: string,
  edit: ImageEdit,
  rendered: RenderedEdit | RenderFailure,
  actions: ImageEditActions,
  /** The page's `updatedAt` the editor drew from; the server refuses the
   *  drawing when the page changed since. */
  base?: number | null,
): Promise<SavedBy> {
  if (typeof rendered === "string") {
    await actions.apply(fileId, edit, rendered)
    return { madeBy: "server", reason: rendered }
  }
  const result = await actions.store(imageEditForm(fileId, edit, rendered, base))
  if (result.stored) return { madeBy: "browser" }
  const reason = `refused: ${result.reason}`
  await actions.apply(fileId, edit, reason)
  return { madeBy: "server", reason }
}
