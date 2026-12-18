import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  NoSuchKey,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import type { BlobStorage, BlobCategory, StorageMode } from "./types"
import { BLOB_CATEGORY_META } from "./types"
import { signingWindow, SIGNED_LINK_TTL_S } from "./signed-link"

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

  async upload(fileId: string, category: BlobCategory, buffer: Buffer, timeoutMs?: number): Promise<string> {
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
      timeoutMs === undefined ? undefined : { abortSignal: AbortSignal.timeout(timeoutMs) },
    )
    return this.getUrl(fileId, category)
  }

  async readHead(fileId: string, category: BlobCategory, bytes: number): Promise<Buffer> {
    return this.getObject(this.key(fileId, category), {
      range: `bytes=0-${bytes - 1}`,
      timeoutMs: 10_000,
    }).then((b) => b.subarray(0, bytes))
  }

  async read(fileId: string, category: BlobCategory, timeoutMs = 30_000): Promise<Buffer> {
    return this.getObject(this.key(fileId, category), { timeoutMs })
  }

  /**
   * Read a blob by the address stored in the DB (`files.*_blob_url`). The
   * bucket is private, so a plain fetch of that address answers 403: scripts
   * and tools that hold an address read it here, with the app's credentials.
   */
  async readBlobUrl(url: string, timeoutMs = 30_000): Promise<Buffer> {
    return this.getObject(this.keyFromUrl(url), { timeoutMs })
  }

  private async getObject(
    key: string,
    { range, timeoutMs }: { range?: string; timeoutMs: number },
  ): Promise<Buffer> {
    const res = await this.s3.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range }),
      { abortSignal: AbortSignal.timeout(timeoutMs) },
    )
    if (!res.Body) throw new Error(`S3 read of ${key} returned no body`)
    return Buffer.from(await res.Body.transformToByteArray())
  }

  private keyFromUrl(url: string): string {
    if (this.mode === "local") {
      const key = this.keyFromLocalUrl(url)
      if (!key) throw new Error("Invalid local blob reference")
      return key
    }
    const urlPrefix = `https://${this.bucket}.s3.${this.region}.amazonaws.com/`
    if (!url.startsWith(urlPrefix)) throw new Error(`Not an address in this bucket: ${url}`)
    return url.slice(urlPrefix.length).split("?")[0]
  }

  /**
   * A link a browser may load for a limited time: a presigned `GetObject`.
   * It is signed for the fixed window the current time falls in, so every
   * link for one object made in the same window is the same and the browser
   * cache keeps working; it stays valid for `SIGNED_LINK_TTL_S`. The cache-bust
   * `version` is signed in as a `v` query parameter (S3 ignores it), so an
   * edited page gets a new link. docs/spec/storage-and-database.md, *S3 provider*.
   */
  async signedUrl(url: string, version?: string | null, now = new Date()): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: this.keyFromUrl(url),
      ResponseCacheControl: "private, max-age=86400",
    })
    if (version) {
      command.middlewareStack.add(
        (next) => (args) => {
          const request = args.request as { query?: Record<string, string> }
          request.query = { ...request.query, v: version }
          return next(args)
        },
        { step: "build", name: "notegruvaVersionParam" },
      )
    }
    return getSignedUrl(this.s3, command, {
      expiresIn: SIGNED_LINK_TTL_S,
      signingDate: signingWindow(now),
    })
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
    if (this.mode === "local") return this.serveBytes(url, version)
    // The bucket is private, so the redirect goes to a signed link. Let the
    // browser cache the redirect, so a page seen again skips the access check
    // and DB read. A versioned URL changes on every edit, so it can be cached
    // for a day (the signed link outlives that); an unversioned one only
    // briefly. `private` keeps shared caches out of it, since the route is
    // org-gated.
    return new Response(null, {
      status: 302,
      headers: {
        Location: await this.signedUrl(url, version),
        "Cache-Control": version
          ? "private, max-age=43200"
          : "private, max-age=300",
      },
    })
  }

  async serveBytes(url: string, version?: string | null): Promise<Response> {
    let res
    try {
      res = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.keyFromUrl(url) }),
        { abortSignal: AbortSignal.timeout(30_000) },
      )
    } catch (err) {
      if (err instanceof NoSuchKey) return Response.json({ error: "File not found" }, { status: 404 })
      return Response.json({ error: "Could not read the image" }, { status: 502 })
    }
    if (!res.Body) return Response.json({ error: "File not found" }, { status: 404 })
    // Streamed through, never held whole. Cached like `serve`'s redirect: a
    // versioned URL changes on every edit.
    const headers = new Headers({
      "Content-Type": res.ContentType ?? "application/octet-stream",
      "Cache-Control": version ? "private, max-age=86400" : "private, no-cache",
    })
    if (res.ContentLength != null) headers.set("Content-Length", String(res.ContentLength))
    return new Response(res.Body.transformToWebStream(), { headers })
  }
}
