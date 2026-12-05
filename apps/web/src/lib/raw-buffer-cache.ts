/**
 * In-memory cache of raw (unprocessed) PDF split buffers.
 * Dev-only: lets the UI inspect the exact PNG that enters the pipeline.
 * Buffers are evicted after TTL_MS to avoid unbounded memory growth.
 */

const cache = new Map<string, { buffer: Buffer; storedAt: number }>()

/** Buffers expire after 30 minutes. */
const TTL_MS = 30 * 60 * 1000

export function storeRawBuffer(fileId: string, buffer: Buffer): void {
  evictExpired()
  cache.set(fileId, { buffer, storedAt: Date.now() })
}

export function getRawBuffer(fileId: string): Buffer | undefined {
  const entry = cache.get(fileId)
  if (!entry) return undefined
  if (Date.now() - entry.storedAt > TTL_MS) {
    cache.delete(fileId)
    return undefined
  }
  return entry.buffer
}

function evictExpired(): void {
  const now = Date.now()
  for (const [id, entry] of cache) {
    if (now - entry.storedAt > TTL_MS) cache.delete(id)
  }
}
