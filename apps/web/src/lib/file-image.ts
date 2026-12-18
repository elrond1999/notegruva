/**
 * Image links for the browser (docs/spec/architecture.md, *Page images*).
 *
 * The bucket is private. The server puts a signed link per image kind in the
 * page data (`PageImageLinks`, made by lib/page-image-links.ts), and the
 * browser loads those straight from the bucket. Everything else goes through
 * the org-gated image route, which answers with a redirect to a fresh signed
 * link: a kind the page data has no link for, a link that failed to load (a tab
 * open past its expiry), `original`, `raw-full` and local storage.
 *
 * The blob lives at a stable, in-place-overwritten path, so an edit (crop /
 * rotate) changes the bytes without changing the address. A `v` derived from
 * the file's `updatedAt` is part of both kinds of link, so an edit gives a new
 * URL while unchanged files keep their cache.
 */
export type FileImageVariant = "preview" | "display" | "cleaned" | "raw" | "raw-full" | "original"

/** Signed links to a page's images, by kind. A missing kind uses the route. */
export type PageImageLinks = Partial<Record<"preview" | "display" | "cleaned" | "raw", string>>

export function fileImageUrl(
  id: string,
  variant?: FileImageVariant,
  version?: number | null,
): string {
  const params = new URLSearchParams()
  if (variant) params.set("variant", variant)
  // Bypass old cached background-only originals, even without a new OCR run.
  if (variant === "original") params.set("layers", "1")
  if (version != null) params.set("v", String(version))
  const qs = params.toString()
  return `/api/files/${id}/image${qs ? `?${qs}` : ""}`
}

/** The page's signed link for `variant` when it has one, else the image route. */
export function pageImageSrc(
  page: { id: string; updatedAt?: number | null; images?: PageImageLinks },
  variant: "preview" | "display" | "cleaned" | "raw",
): string {
  return page.images?.[variant] ?? fileImageUrl(page.id, variant, page.updatedAt)
}

/**
 * `onError` for an `<img>` showing a signed link: when the link fails (expired
 * after a tab stayed open for a day), load the same image through the image
 * route once. The route checks the org and redirects to a fresh link.
 */
export function fallBackToImageRoute(
  id: string,
  variant: FileImageVariant,
  version?: number | null,
): (event: { currentTarget: HTMLImageElement }) => void {
  return ({ currentTarget: img }) => {
    const route = fileImageUrl(id, variant, version)
    if (img.dataset.routeFallback === "1") return
    img.dataset.routeFallback = "1"
    img.removeAttribute("srcset")
    img.src = route
  }
}

/**
 * The cleaned image's URL for the image editor: the bytes come from this
 * origin (`inline=1`) instead of a redirect to the bucket, so the editor's
 * canvas can read what it drew and upload it (docs/spec.md, *Image edits*).
 */
export function editableImageUrl(id: string, version?: number | null): string {
  const params = new URLSearchParams({ variant: "cleaned", inline: "1" })
  if (version != null) params.set("v", String(version))
  return `/api/files/${id}/image?${params.toString()}`
}
