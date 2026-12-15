/**
 * Build the URL for a file's served image.
 *
 * The blob lives at a stable, in-place-overwritten path, so an edit (crop /
 * rotate) changes the bytes without changing the URL. The served response is
 * cached aggressively (`immutable`), so the browser would keep showing the old
 * image. Appending a `v` derived from the file's `updatedAt` busts that cache
 * the moment the file is edited, while unchanged files keep their long cache.
 */
export type FileImageVariant = "preview" | "cleaned" | "raw" | "raw-full" | "original"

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
