/**
 * Blob categories the system manages. The per-page categories (raw, cleaned,
 * previews) are keyed by file id; `source` is keyed by a per-upload source id
 * and holds the original uploaded PDF once, shared by all of its page rows
 * (source-PDF fan-out — see db/schema.ts files.sourceId).
 *
 * `email-hold` is the odd one out: an attachment from an inbound email whose
 * sender isn't approved yet, parked so the director can approve and replay it
 * (lib/email-hold.ts). It is deliberately opaque — one blob per attachment,
 * keyed by its own id, with the real filename and MIME kept on the delivery
 * row rather than in the key, because a hold can mix PDFs and images. It is
 * never served to a browser, only read back as a Buffer on replay.
 *
 * `original` is a page exactly as it came in, before cleanup,
 * keyed by file id and kept for 7 days (lib/original-scan.ts). Stored as
 * received, whatever the image format, like `raw`, except that a TIFF becomes
 * a PNG so a browser can show it.
 *
 * `external-debug` holds what a failed Styreportalen sync left behind (trace,
 * screenshot, page tree; lib/external/debug-bundle.ts), keyed by a random id.
 * Never served to a browser; read back by `scripts/sync-debug.mts`, swept after
 * a month.
 *
 * `bars` holds the bar facts the OMR service read from a page (lib/bar-facts-store.ts),
 * keyed by file id. A reduced copy of the notes on a licensed page: never
 * served to a browser, and tooling prints scores and counts, never the facts.
 */
export type BlobCategory =
  | "raw"
  | "original"
  | "raw-preview"
  | "cleaned"
  | "preview"
  | "display"
  | "source"
  | "email-hold"
  | "external-debug"
  | "bars"
  | "download"

/** Extension and MIME type for each category. */
export const BLOB_CATEGORY_META: Record<BlobCategory, { ext: string; contentType: string }> = {
  raw: { ext: "png", contentType: "image/png" },
  original: { ext: "png", contentType: "image/png" },
  "raw-preview": { ext: "webp", contentType: "image/webp" },
  cleaned: { ext: "png", contentType: "image/png" },
  preview: { ext: "webp", contentType: "image/webp" },
  display: { ext: "webp", contentType: "image/webp" },
  source: { ext: "pdf", contentType: "application/pdf" },
  "email-hold": { ext: "bin", contentType: "application/octet-stream" },
  "external-debug": { ext: "zip", contentType: "application/zip" },
  download: { ext: "bin", contentType: "application/octet-stream" },
  bars: { ext: "json", contentType: "application/json" },
}

export type StorageMode = "local" | "remote"

/** Abstract blob storage provider. */
export interface BlobStorage {
  readonly mode: StorageMode

  /** Upload a buffer and return the canonical URL stored in the DB. */
  upload(fileId: string, category: BlobCategory, buffer: Buffer, timeoutMs?: number): Promise<string>

  /**
   * Read a blob back as a Buffer.
   * For remote providers this reads through the S3 API with the app's
   * credentials (the bucket is private); for local it reads from disk.
   * `timeoutMs` bounds a remote fetch (default 30s); pass a larger value for big
   * blobs like the source PDF, which a worker re-reads under CPU contention.
   */
  read(fileId: string, category: BlobCategory, timeoutMs?: number): Promise<Buffer>

  /**
   * The first `bytes` of a blob (an image header), without fetching the rest
   * where the provider can. `storeImageEdit` reads the stored image's size
   * this way.
   */
  readHead(fileId: string, category: BlobCategory, bytes: number): Promise<Buffer>

  /**
   * Read a blob by the address stored in the DB (`files.*_blob_url`). Remote
   * storage is private, so nothing may fetch that address directly.
   */
  readBlobUrl(url: string, timeoutMs?: number): Promise<Buffer>

  /**
   * A link a browser may load for a limited time (docs/spec/storage-and-database.md,
   * *S3 provider*), with `version` signed in. Null when the provider has no
   * such link (local storage): the browser then uses the image route.
   */
  signedUrl(url: string, version?: string | null): Promise<string | null>

  /** Resolve the URL for a blob without uploading. */
  getUrl(fileId: string, category: BlobCategory): string

  /** Delete blobs by their stored URLs. */
  deleteByUrls(urls: string[]): Promise<void>

  /**
   * Delete a category's blobs written before `cutoff`. Returns how many went.
   * Optional so test fakes need not carry it; only short-lived categories
   * (`external-debug`, `original`) are swept this way.
   */
  deleteOlderThan?(category: BlobCategory, cutoff: Date): Promise<number>

  /**
   * Every blob under the configured prefix: the id its key names and its size.
   * Optional; used for the daily storage count (lib/metrics/storage-usage.ts).
   */
  listBlobs?(): Promise<Array<{ id: string; bytes: number }>>

  /** Delete all blobs under the configured prefix. Returns count of deleted objects. */
  deleteAll(): Promise<number>

  /**
   * Serve a blob for an HTTP response.
   * Remote: returns a 302 redirect to a signed link. Local: streams the file
   * bytes. `version` (the request's cache-bust token) is signed into the
   * redirect target so a re-edited blob isn't served stale from the browser cache.
   */
  serve(url: string, version?: string | null): Promise<Response>

  /**
   * Serve a blob's bytes from this origin, never a redirect. The image editor
   * draws the image on a canvas, and a canvas that drew an image from another
   * origin (the S3 bucket, which has no CORS) can not be read back.
   */
  serveBytes(url: string, version?: string | null): Promise<Response>
}
