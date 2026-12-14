/**
 * Read a stored page image (or any blob) by its address, for diagnose tools.
 *
 * The bucket is private (docs/spec/storage-and-database.md, *S3 provider*):
 * a plain fetch or curl of a `files.*_blob_url` address answers 403. This
 * reads it with the app's AWS key instead, loading `apps/web/.env.local` when
 * the key is not in the environment yet (`pnpm env:pull` writes that file).
 * Other http(s) URLs are fetched as before, and anything else is a local file.
 *
 * Never open what this returns as an image in an agent session: sheet music
 * is licensed. Mask it first (mask-page.mts), see CLAUDE.md.
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ENV_FILE = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/.env.local")

type Reader = { readBlobUrl(url: string, timeoutMs?: number): Promise<Buffer> }
let reader: Reader | undefined

async function bucketReader(): Promise<Reader> {
  if (reader) return reader
  if (!process.env.AWS_ACCESS_KEY_ID && existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE)
  if (!process.env.AWS_ACCESS_KEY_ID || !process.env.S3_BUCKET) {
    throw new Error(`No AWS key: run \`pnpm env:pull\` so ${ENV_FILE} exists`)
  }
  const { S3BlobStorage } = await import("../../../apps/web/src/lib/storage/s3-provider.ts")
  reader = new S3BlobStorage()
  return reader
}

/** True for an object address in an S3 bucket (`files.*_blob_url`). */
export function isBucketAddress(input: string): boolean {
  return /^https:\/\/[^/]+\.s3\.[^/]+\.amazonaws\.com\//.test(input)
}

export async function readBlob(input: string, timeoutMs = 60_000): Promise<Buffer> {
  if (isBucketAddress(input)) return (await bucketReader()).readBlobUrl(input, timeoutMs)
  if (/^https?:\/\//.test(input)) {
    const res = await fetch(input, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error(`${input}: ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
  }
  return readFileSync(input)
}
