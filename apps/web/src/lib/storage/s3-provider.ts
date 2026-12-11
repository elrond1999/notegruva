import {
  S3Client,
  S3ServiceException,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3"
import type { BlobStorage, BlobCategory, StorageMode } from "./types"
import { BLOB_CATEGORY_META } from "./types"

export class S3BlobStorage implements BlobStorage {
  readonly mode: StorageMode

  private s3: S3Client
  private bucket: string
  private region: string
  private prefix: string

  constructor(privateBucket?: string) {
    this.mode = privateBucket ? "local" : "remote"
    this.region = privateBucket ? "auto" : (process.env.S3_REGION ?? "eu-west-1")
    this.bucket = privateBucket ?? process.env.S3_BUCKET!
    this.prefix = process.env.BLOB_PATH_PREFIX || "development"
    this.s3 = new S3Client({
      region: this.region,
      ...(privateBucket ? {
        endpoint: process.env.TIGRIS_ENDPOINT || "https://t3.storage.dev",
        forcePathStyle: true,
        credentials: {
          accessKeyId: process.env.TIGRIS_ACCESS_KEY_ID!,
          secretAccessKey: process.env.TIGRIS_SECRET_ACCESS_KEY!,
        },
      } : {
        credentials: {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
        },
      }),
    })
  }

  private publicUrl(key: string): string {
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`
  }

  private key(fileId: string, category: BlobCategory): string {
    const { ext } = BLOB_CATEGORY_META[category]
    return `${this.prefix}/${category}/${fileId}.${ext}`
  }

  private keyFromLocalUrl(url: string): string | undefined {
    const path = /^local:\/\/\/([a-z-]+\/[\w-]+\.[a-z0-9]+)$/.exec(url)?.[1]
    return path ? `${this.prefix}/${path}` : undefined
  }

  private getObject(key: string, timeoutMs: number, range?: string) {
    return this.s3.send(new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Range: range,
    }), { abortSignal: AbortSignal.timeout(timeoutMs) })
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
      }),
    )
    return this.getUrl(fileId, category)
  }

  async readHead(fileId: string, category: BlobCategory, bytes: number): Promise<Buffer> {
    if (this.mode === "local") {
      const { Body } = await this.getObject(this.key(fileId, category), 10_000, `bytes=0-${bytes - 1}`)
      if (!Body) throw new Error("Empty response from private blob storage")
      return Buffer.from(await Body.transformToByteArray()).subarray(0, bytes)
    }
    const resp = await fetch(this.getUrl(fileId, category), {
      headers: { Range: `bytes=0-${bytes - 1}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!resp.ok) throw new Error(`S3 fetch failed: ${resp.status}`)
    // 206 with the range; a 200 (no range support) sends it all, cut it here.
    return Buffer.from(await resp.arrayBuffer()).subarray(0, bytes)
  }

  async read(fileId: string, category: BlobCategory, timeoutMs = 30_000): Promise<Buffer> {
    if (this.mode === "local") {
      const { Body } = await this.getObject(this.key(fileId, category), timeoutMs)
      if (!Body) throw new Error("Empty response from private blob storage")
      return Buffer.from(await Body.transformToByteArray())
    }
    const url = this.getUrl(fileId, category)
    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!resp.ok) throw new Error(`S3 fetch failed: ${resp.status}`)
    return Buffer.from(await resp.arrayBuffer())
  }

  getUrl(fileId: string, category: BlobCategory): string {
    if (this.mode === "local") {
      return `local:///${category}/${fileId}.${BLOB_CATEGORY_META[category].ext}`
    }
    return this.publicUrl(this.key(fileId, category))
  }

  async deleteByUrls(urls: string[]): Promise<void> {
    if (urls.length === 0) return

    const urlPrefix = `https://${this.bucket}.s3.${this.region}.amazonaws.com/`
    const keys = this.mode === "local"
      ? urls.map((url) => this.keyFromLocalUrl(url)).filter((key) => key !== undefined)
      : urls.map((url) => url.replace(urlPrefix, ""))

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
    if (this.mode === "local") return this.servePrivate(url, version)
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
    if (this.mode === "local") return this.servePrivate(url, version)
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

  private async servePrivate(url: string, version?: string | null): Promise<Response> {
    const key = this.keyFromLocalUrl(url)
    if (!key) return Response.json({ error: "File not found" }, { status: 404 })
    try {
      const object = await this.getObject(key, 30_000)
      if (!object.Body) return Response.json({ error: "File unavailable" }, { status: 502 })
      const headers = new Headers({
        "Content-Type": object.ContentType ?? "application/octet-stream",
        "Cache-Control": version ? "private, max-age=86400" : "private, no-cache",
      })
      if (object.ContentLength !== undefined) headers.set("Content-Length", String(object.ContentLength))
      return new Response(object.Body.transformToWebStream(), { headers })
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
        return Response.json({ error: "File not found" }, { status: 404 })
      }
      return Response.json({ error: "File unavailable" }, { status: 502 })
    }
  }
}
