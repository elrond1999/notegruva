/**
 * Legacy facade — delegates to storage providers.
 * New code should import from "@/lib/storage" directly.
 */
import { getStorage } from "@/lib/storage"

function s3() {
  return getStorage("remote")
}

export function getPrefix(): string {
  return process.env.BLOB_PATH_PREFIX || "development"
}

export function getRawFullBlobUrl(fileId: string): string {
  return s3().getUrl(fileId, "raw")
}

export async function uploadRawFullBlob(
  fileId: string,
  buffer: Buffer,
): Promise<string> {
  return s3().upload(fileId, "raw", buffer)
}

export async function uploadRawPreviewBlob(
  fileId: string,
  buffer: Buffer,
): Promise<string> {
  return s3().upload(fileId, "raw-preview", buffer)
}

export async function uploadCleanedBlob(
  fileId: string,
  buffer: Buffer,
): Promise<string> {
  return s3().upload(fileId, "cleaned", buffer)
}

export async function uploadPreviewBlob(
  fileId: string,
  buffer: Buffer,
): Promise<string> {
  return s3().upload(fileId, "preview", buffer)
}

export async function deleteAllBlobs(): Promise<number> {
  return s3().deleteAll()
}

export async function deleteBlobsByUrls(urls: string[]): Promise<void> {
  return s3().deleteByUrls(urls)
}
