import pLimit from "p-limit"
import type { BlobStorage } from "@/lib/storage"
import { hasLiveOriginal } from "@/lib/original-scan"
import { recoverScannerPage } from "@/lib/source-cache"

// The first deployment that saved complete scanner originals was on Dec 15.
// Include uploads in flight during rollout. This compatibility path ages out
// with the last seven-day original. Never rewrite a blob or restart its TTL.
const COMPOSITE_INTAKE = Date.parse("2026-12-15T07:00:00Z")
const renderOne = pLimit(1)

interface OriginalPage {
  createdAt: Date
  originalExpiresAt: Date | null
  sourceId: string | null
  sourcePageNumber: number | null
  noteSetId: string
}

/** Called only after the file's organisation and original access checks.
 * Reconstruct just this page, before orientation, crop or OCR. */
export async function legacyOriginal(file: OriginalPage, storage: BlobStorage, signal: AbortSignal) {
  const { sourceId, sourcePageNumber, noteSetId } = file
  if (!sourceId || !sourcePageNumber || file.createdAt.getTime() >= COMPOSITE_INTAKE) return null
  return renderOne(async () => {
    if (signal.aborted || !hasLiveOriginal(file.originalExpiresAt)) return null
    const page = await recoverScannerPage(sourceId, sourcePageNumber, storage, noteSetId)
    return page?.scannerMasks ? page.image : null
  }).catch(() => null)
}
