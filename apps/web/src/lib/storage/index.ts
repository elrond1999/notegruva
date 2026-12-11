import { S3BlobStorage } from "./s3-provider"
import { LocalBlobStorage } from "./local-provider"
import type { BlobStorage, StorageMode } from "./types"

export type { BlobStorage, BlobCategory, StorageMode } from "./types"
export { BLOB_CATEGORY_META } from "./types"

let s3Instance: BlobStorage | undefined
let localInstance: BlobStorage | undefined

function createLocalStorage(): BlobStorage {
  const bucket = process.env.TIGRIS_BLOB_BUCKET?.trim()
  return bucket ? new S3BlobStorage(bucket) : new LocalBlobStorage()
}

/** Get the provider for the given storage mode. */
export function getStorage(mode: StorageMode): BlobStorage {
  if (mode === "local") {
    localInstance ??= createLocalStorage()
    return localInstance
  }
  s3Instance ??= new S3BlobStorage()
  return s3Instance
}

/** The default storage mode for newly created notesets. */
export function getDefaultStorageMode(): StorageMode {
  const env = process.env.DEFAULT_STORAGE_MODE
  if (env === "local" || env === "remote") return env
  return "remote"
}

/** Determine storage mode from a stored URL. */
export function detectModeFromUrl(url: string): StorageMode {
  return url.startsWith("local:///") ? "local" : "remote"
}
