import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3"
import type { BlobStorage, BlobCategory } from "./types"
import { BLOB_CATEGORY_META } from "./types"

export class S3BlobStorage implements BlobStorage {
  readonly mode = "remote" as const

  private s3: S3Client
  private bucket: string
  private region: string
  private prefix: string

  constructor() {
    this.region = process.env.S3_REGION ?? "eu-west-1"
    this.bucket = process.env.S3_BUCKET!
    this.prefix = process.env.BLOB_PATH_PREFIX || "development"
    this.s3 = new S3Client({
      region: this.region,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
      },
    })
  }

  private publicUrl(key: string): string {
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`
  }

  private key(fileId: string, category: BlobCategory): string {
    const { ext } = BLOB_CATEGORY_META[category]
    return `${this.prefix}/${category}/${fileId}.${ext}`
  }

  async upload(fileId: string, category: BlobCategory, buffer: Buffer): Promise<string> {
    const k = this.key(fileId, category)
    const { contentType } = BLOB_CATEGORY_META[category]
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: k,
        Body: buffer,
        ContentType: contentType,
        ...(category === "download" ? { CacheControl: "private, no-store" } : {}),
      }),
    )
    return this.publicUrl(k)
  }

  async readHead(fileId: string, category: BlobCategory, bytes: number): Promise<Buffer> {
    const resp = await fetch(this.getUrl(fileId, category), {
      headers: { Range: `bytes=0-${bytes - 1}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!resp.ok) throw new Error(`S3 fetch failed: ${resp.status}`)
    // 206 with the range; a 200 (no range support) sends it all, cut it here.
    return Buffer.from(await resp.arrayBuffer()).subarray(0, bytes)
  }

  async read(fileId: string, category: BlobCategory, timeoutMs = 30_000): Promise<Buffer> {
    const url = this.getUrl(fileId, category)
    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!resp.ok) throw new Error(`S3 fetch failed: ${resp.status}`)
    return Buffer.from(await resp.arrayBuffer())
  }

  getUrl(fileId: string, category: BlobCategory): string {
    return this.publicUrl(this.key(fileId, category))
  }

  async deleteByUrls(urls: string[]): Promise<void> {
    if (urls.length === 0) return

    const urlPrefix = `https://${this.bucket}.s3.${this.region}.amazonaws.com/`
    const keys = urls.map((url) => url.replace(urlPrefix, ""))

    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000)
      await this.s3.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: {
            Objects: batch.map((key) => ({ Key: key })),
          },
        }),
      )
    }
  }

  async deleteOlderThan(category: BlobCategory, cutoff: Date): Promise<number> {
    let deleted = 0
    let continuationToken: string | undefined
    do {
      const listResult = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: `${this.prefix}/${category}/`,
          ContinuationToken: continuationToken,
        }),
      )
      const old = (listResult.Contents ?? []).filter(
        (o) => o.Key && o.LastModified && o.LastModified < cutoff,
      )
      if (old.length > 0) {
        await this.s3.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: old.map((o) => ({ Key: o.Key })) },
          }),
        )
        deleted += old.length
      }
      continuationToken = listResult.IsTruncated ? listResult.NextContinuationToken : undefined
    } while (continuationToken)
    return deleted
  }

  async listBlobs(): Promise<Array<{ id: string; bytes: number }>> {
    const blobs: Array<{ id: string; bytes: number }> = []
    let continuationToken: string | undefined
    do {
      const listResult = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: `${this.prefix}/`,
          ContinuationToken: continuationToken,
        }),
      )
      for (const o of listResult.Contents ?? []) {
        const id = (o.Key ?? "").split("/").pop()?.replace(/\.[^.]+$/, "") ?? ""
        blobs.push({ id, bytes: o.Size ?? 0 })
      }
      continuationToken = listResult.IsTruncated ? listResult.NextContinuationToken : undefined
    } while (continuationToken)
    return blobs
  }

  async deleteAll(): Promise<number> {
    let deleted = 0
    let continuationToken: string | undefined

    do {
      const listResult = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: this.prefix,
          ContinuationToken: continuationToken,
        }),
      )

      const objects = listResult.Contents
      if (objects && objects.length > 0) {
        await this.s3.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: {
              Objects: objects.map((o) => ({ Key: o.Key })),
            },
          }),
        )
        deleted += objects.length
      }

      continuationToken = listResult.IsTruncated
        ? listResult.NextContinuationToken
        : undefined
    } while (continuationToken)

    return deleted
  }

  async serve(url: string, version?: string | null): Promise<Response> {
    // Append the cache-bust token to the S3 object URL so an in-place edit
    // (same key, new bytes) isn't served from the browser's cache of the old
    // object. S3 ignores the unknown query param.
    const target = version
      ? `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(version)}`
      : url
    // Let the browser cache the redirect, so a page seen again (or warmed by
    // the lightbox preloader) skips the access check + DB read round trip. A
    // versioned URL changes on every edit, so it can be cached for a day; an
    // unversioned one only briefly. `private` keeps shared caches out of it,
    // since the route is org-gated.
    return new Response(null, {
      status: 302,
      headers: {
        Location: target,
        "Cache-Control": version
          ? "private, max-age=86400"
          : "private, max-age=300",
      },
    })
  }

  async serveBytes(url: string, version?: string | null): Promise<Response> {
    const resp = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!resp.ok || !resp.body) {
      // A missing object on a public bucket answers 403, not 404.
      const missing = resp.status === 404 || resp.status === 403
      return Response.json({ error: "File not found" }, { status: missing ? 404 : 502 })
    }
    // Streamed through, never held whole. Cached like `serve`'s redirect: a
    // versioned URL changes on every edit.
    const headers = new Headers({
      "Content-Type": resp.headers.get("Content-Type") ?? "application/octet-stream",
      "Cache-Control": version ? "private, max-age=86400" : "private, no-cache",
    })
    const length = resp.headers.get("Content-Length")
    if (length) headers.set("Content-Length", length)
    return new Response(resp.body, { headers })
  }
}
