import { mkdir, open, readFile, writeFile, rm, readdir, stat } from "node:fs/promises"
import { join, resolve } from "node:path"
import type { BlobStorage, BlobCategory } from "./types"
import { BLOB_CATEGORY_META } from "./types"

const ALL_CATEGORIES: BlobCategory[] = ["raw", "original", "raw-preview", "cleaned", "preview", "display", "source", "bars"]

export class LocalBlobStorage implements BlobStorage {
  readonly mode = "local" as const

  private baseDir: string

  constructor() {
    const prefix = process.env.BLOB_PATH_PREFIX || "development"
    this.baseDir = resolve(process.env.LOCAL_BLOB_DIR || "../../data/blobs", prefix)
  }

  private filePath(fileId: string, category: BlobCategory): string {
    const { ext } = BLOB_CATEGORY_META[category]
    return join(this.baseDir, category, `${fileId}.${ext}`)
  }

  private toUrl(category: BlobCategory, fileId: string): string {
    const { ext } = BLOB_CATEGORY_META[category]
    return `local:///${category}/${fileId}.${ext}`
  }

  private parseUrl(url: string): { category: BlobCategory; fileId: string } {
    const path = url.replace("local:///", "")
    const [category, filename] = path.split("/")
    const fileId = filename.replace(/\.[^.]+$/, "")
    return { category: category as BlobCategory, fileId }
  }

  async upload(fileId: string, category: BlobCategory, buffer: Buffer): Promise<string> {
    const fp = this.filePath(fileId, category)
    await mkdir(join(this.baseDir, category), { recursive: true })
    await writeFile(fp, buffer)
    return this.toUrl(category, fileId)
  }

  async read(fileId: string, category: BlobCategory, _timeoutMs?: number): Promise<Buffer> {
    // Local reads are disk I/O; the timeout (for bounding remote fetches) is moot.
    return readFile(this.filePath(fileId, category))
  }

  async readHead(fileId: string, category: BlobCategory, bytes: number): Promise<Buffer> {
    const handle = await open(this.filePath(fileId, category), "r")
    try {
      const buf = Buffer.alloc(bytes)
      const { bytesRead } = await handle.read(buf, 0, bytes, 0)
      return buf.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  }

  getUrl(fileId: string, category: BlobCategory): string {
    return this.toUrl(category, fileId)
  }

  async deleteByUrls(urls: string[]): Promise<void> {
    await Promise.all(
      urls.map(async (url) => {
        if (!url.startsWith("local:///")) return
        const { category, fileId } = this.parseUrl(url)
        await rm(this.filePath(fileId, category), { force: true })
      }),
    )
  }

  async deleteOlderThan(category: BlobCategory, cutoff: Date): Promise<number> {
    const dir = join(this.baseDir, category)
    let count = 0
    try {
      for (const entry of await readdir(dir)) {
        const path = join(dir, entry)
        if ((await stat(path)).mtime < cutoff) {
          await rm(path, { force: true })
          count++
        }
      }
    } catch {
      // directory may not exist
    }
    return count
  }

  async deleteAll(): Promise<number> {
    let count = 0
    for (const category of ALL_CATEGORIES) {
      const dir = join(this.baseDir, category)
      try {
        const entries = await readdir(dir)
        for (const entry of entries) {
          await rm(join(dir, entry), { force: true })
          count++
        }
      } catch {
        // directory may not exist
      }
    }
    return count
  }

  // `version` is unused locally: this serves bytes directly, and the request
  // URL (/api/files/<id>/image?...&v=<version>) already carries the token, so
  // the browser cache key changes on edit without touching the file path.
  async serve(url: string, _version?: string | null): Promise<Response> {
    const { category, fileId } = this.parseUrl(url)
    const { contentType } = BLOB_CATEGORY_META[category]
    const buffer = await readFile(this.filePath(fileId, category))
    return new Response(buffer, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    })
  }

  async readBlobUrl(url: string): Promise<Buffer> {
    const { category, fileId } = this.parseUrl(url)
    return readFile(this.filePath(fileId, category))
  }

  // No public address for a file on disk: the browser uses the image route.
  async signedUrl(): Promise<null> {
    return null
  }

  // `serve` already sends the bytes from this origin.
  serveBytes(url: string, version?: string | null): Promise<Response> {
    return this.serve(url, version)
  }
}
