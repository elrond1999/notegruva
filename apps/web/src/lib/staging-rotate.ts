/**
 * "Roter" on pages picked in the staging area: each page is turned the way
 * "Rediger bilde" turns one (the browser draws it, the server stores it, and
 * the server draws it when the browser could not; lib/image-edit-save.ts),
 * one page after the other, then the workers read the turned images
 * (`readEditedPages`, lib/staging-page-actions.ts). A page that fails is
 * counted and skipped, so one bad page does not stop the rest.
 */
import type { ImageEdit } from "@/lib/image-edit-geometry"
import { saveImageEdit, type ImageEditActions } from "@/lib/image-edit-save"
import type { RenderFailure, RenderedEdit } from "@/lib/image-edit-render"

export interface RotatePage {
  id: string
  updatedAt: number | null
}

export interface RotateDeps extends ImageEditActions {
  /** Draw the edit of the page's stored image (load it, then `renderImageEdit`). */
  render(page: RotatePage, edit: ImageEdit): Promise<RenderedEdit | RenderFailure>
  /** Queue the stored images to be read. */
  read(fileIds: string[]): Promise<{ queued: number }>
}

export async function rotatePages(
  pages: RotatePage[],
  rotation: 90 | 180 | 270,
  deps: RotateDeps,
): Promise<{ turned: number; failed: number }> {
  const edit: ImageEdit = { rotation, crop: null }
  const turned: string[] = []
  let failed = 0
  for (const page of pages) {
    try {
      const rendered = await deps.render(page, edit)
      await saveImageEdit(page.id, edit, rendered, deps, page.updatedAt)
      turned.push(page.id)
    } catch {
      failed++
    }
  }
  if (turned.length > 0) await deps.read(turned)
  return { turned: turned.length, failed }
}

/** Load a stored image so the browser can draw it. Resolves with the
 *  element, or rejects when it does not load. */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`could not load ${src}`))
    image.src = src
  })
}
