import { db } from "@/db/index"
import { files } from "@/db/schema"
import { eq } from "drizzle-orm"
import { getStorage } from "@/lib/storage"
import type { StorageMode } from "@/lib/storage"
import { requireFileOrgOrResponse } from "@/lib/note-set-access"
import { hasLiveOriginal } from "@/lib/original-scan"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const { searchParams } = new URL(request.url)
  const variant = searchParams.get("variant")
  // Cache-bust token (file.updatedAt epoch); forwarded to the redirect target
  // so an in-place edit isn't served stale from cache. See lib/file-image.ts.
  const version = searchParams.get("v")

  // Org gate up front — covers the `raw-full` branch too, which serves bytes by
  // id without touching the file row. Out-of-org (or missing) files 404.
  const access = await requireFileOrgOrResponse(id)
  if (access instanceof Response) return access

  const file = await db.query.files.findFirst({
    where: eq(files.id, id),
    with: { noteSet: { columns: { storageMode: true } } },
  })

  const storageMode: StorageMode = file?.noteSet?.storageMode ?? "remote"
  const storage = getStorage(storageMode)

  if (variant === "raw-full") {
    return storage.serve(storage.getUrl(id, "raw"), version)
  }

  if (!file) {
    return Response.json({ error: "Not found" }, { status: 404 })
  }

  if (variant === "original") {
    const missing = () => Response.json({ error: "File not found" }, { status: 404 })
    if (!hasLiveOriginal(file.originalExpiresAt)) return missing()
    if (file.sourceId && file.sourcePageNumber) {
      const { legacyOriginal } = await import("@/lib/legacy-original")
      const image = await legacyOriginal(file, storage, request.signal)
      const remaining = Math.floor((file.originalExpiresAt!.getTime() - Date.now()) / 1000)
      if (remaining <= 0) return missing()
      if (image) {
        return new Response(new Uint8Array(image), {
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": `private, max-age=${Math.min(remaining, 86400)}`,
          },
        })
      }
    }
    return storage.serve(storage.getUrl(id, "original"), version)
  }

  // Redirect to blob URL (raw falls back to cleaned since new files skip raw upload,
  // and display to cleaned until the page has one: storeDisplayImage)
  const blobUrl =
    variant === "preview"
      ? file.previewBlobUrl
      : variant === "display"
        ? file.displayBlobUrl ?? file.cleanedBlobUrl
        : variant === "cleaned"
          ? file.cleanedBlobUrl
          : file.rawBlobUrl ?? file.cleanedBlobUrl

  if (blobUrl) {
    // The image editor draws the cleaned image on a canvas and reads it back,
    // which a cross-origin redirect would forbid (lib/file-image.ts).
    if (variant === "cleaned" && searchParams.get("inline") === "1") {
      return storage.serveBytes(blobUrl, version)
    }
    return storage.serve(blobUrl, version)
  }

  return Response.json({ error: "File not found" }, { status: 404 })
}
