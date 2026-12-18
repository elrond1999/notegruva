import { detectModeFromUrl, getStorage, type StorageMode } from "@/lib/storage"
import type { PageImageLinks } from "@/lib/file-image"

/** The stored image addresses of one page (`files.*_blob_url`). */
export interface PageBlobUrls {
  previewBlobUrl?: string | null
  displayBlobUrl?: string | null
  cleanedBlobUrl?: string | null
  rawBlobUrl?: string | null
}

/**
 * Signed links for a page's images, for the page data the server sends to the
 * browser (docs/spec/architecture.md, *Page images*). The bucket is private,
 * so these links are the only way a browser loads a page image without the
 * image route; the caller has already checked that the page belongs to the
 * member's org. Signing is local work (no database, no network).
 *
 * Falls back like the image route: `display` to `cleaned` until the page has
 * one, `raw` to `cleaned`. A kind the page has no address for is left out, and
 * the browser uses the image route for it. Undefined with local storage.
 */
export async function pageImageLinks(
  page: PageBlobUrls,
  version: number | null | undefined,
): Promise<PageImageLinks | undefined> {
  const any = page.cleanedBlobUrl ?? page.previewBlobUrl ?? page.rawBlobUrl
  if (!any || detectModeFromUrl(any) === "local") return undefined
  const storage = getStorage("remote")
  const v = version != null ? String(version) : null
  // An address outside the bucket (an old or test row) gets no link: the
  // browser uses the image route for it, and the page still renders.
  const sign = async (url: string | null | undefined) =>
    url ? ((await storage.signedUrl(url, v).catch(() => null)) ?? undefined) : undefined

  const [preview, cleaned, display, raw] = await Promise.all([
    sign(page.previewBlobUrl),
    sign(page.cleanedBlobUrl),
    page.displayBlobUrl ? sign(page.displayBlobUrl) : undefined,
    // A cleaned page never shows its raw scan; skip the work.
    page.cleanedBlobUrl ? undefined : sign(page.rawBlobUrl),
  ])
  const links: PageImageLinks = {}
  if (preview) links.preview = preview
  if (cleaned) links.cleaned = cleaned
  const shown = display ?? cleaned
  if (shown) links.display = shown
  const rawShown = raw ?? cleaned
  if (rawShown) links.raw = rawShown
  return links
}

/**
 * The signed `preview` link of one page by its id (a cover in a list), for a
 * note set in `mode` storage. The preview's address follows from the id
 * (`getUrl`), so a list needs no extra read of the file row.
 */
export async function previewLinkById(
  fileId: string | null | undefined,
  version: number | null | undefined,
  mode: StorageMode,
): Promise<string | undefined> {
  if (!fileId) return undefined
  const storage = getStorage(mode)
  const link = await storage
    .signedUrl(storage.getUrl(fileId, "preview"), version != null ? String(version) : null)
    .catch(() => null)
  return link ?? undefined
}
