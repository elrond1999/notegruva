import type { BlobStorage } from "@/lib/storage"
import { scannerPage, extractPageImage, openPdfDocument, type PageImage, type PDFDocumentProxy } from "@/lib/pdf-split"

/**
 * Per-worker cache of opened source-PDF documents.
 *
 * Source-PDF fan-out (see db/schema.ts files.sourceId) means each worker claims
 * individual *page* rows of a shared PDF and renders them itself. Re-reading and
 * re-parsing a 100 MB PDF for every page would dominate the work, so we keep the
 * parsed `PDFDocumentProxy` around: claims arrive ordered by sort_order (= page
 * number), so a worker tends to grab consecutive pages of the same document and
 * reuse one warm proxy.
 *
 * The cache is bounded to a couple of documents so memory stays flat across a
 * long-lived worker process. That also needs each page released after use
 * (`extractPageImage` does it): an open document otherwise keeps every page's
 * decoded image. Entries are **ref-counted**: an evicted document is
 * only destroyed once its last in-flight page extraction finishes, so eviction
 * (or a second concurrent PDF) can never pull a document out from under a render
 * in progress. R2 egress is free, so the occasional reload after eviction is
 * cheap.
 */

interface SourceEntry {
  proxy: Promise<PDFDocumentProxy>
  /** In-flight page extractions holding this document open. */
  refs: number
  /** Evicted from the cache; destroy as soon as refs hits zero. */
  evicted: boolean
}

/** Keep at most this many parsed PDFs resident per worker process. */
const MAX_RESIDENT = 2

/**
 * Read timeout for the source PDF. Generous because it's a large blob (tens of
 * MB) fetched once per worker, sometimes while the worker's other page slots are
 * busy with CPU-heavy render/OCR that can briefly starve the fetch's socket
 * reads — far longer than a small page blob's default 30s.
 */
const SOURCE_READ_TIMEOUT_MS = 120_000

/** Re-acquire attempts when a source load fails (e.g. a transient read timeout). */
const MAX_LOAD_ATTEMPTS = 3

/** Insertion order doubles as LRU recency (re-set on hit to bump to newest). */
const cache = new Map<string, SourceEntry>()

function destroyWhenIdle(entry: SourceEntry): void {
  if (entry.refs === 0) {
    entry.proxy.then((pdf) => pdf.destroy()).catch(() => {})
  }
}

function evictExcess(): void {
  while (cache.size > MAX_RESIDENT) {
    const oldestKey = cache.keys().next().value as string | undefined
    if (oldestKey === undefined) return
    const entry = cache.get(oldestKey)!
    cache.delete(oldestKey)
    entry.evicted = true
    destroyWhenIdle(entry)
  }
}

function acquire(sourceId: string, storage: BlobStorage): SourceEntry {
  const existing = cache.get(sourceId)
  if (existing) {
    // Bump recency.
    cache.delete(sourceId)
    cache.set(sourceId, existing)
    return existing
  }
  const entry: SourceEntry = {
    proxy: storage.read(sourceId, "source", SOURCE_READ_TIMEOUT_MS).then((buf) => openPdfDocument(buf)),
    refs: 0,
    evicted: false,
  }
  // Self-heal: a failed load (e.g. a read timeout) must NOT stay cached — every
  // other page on this worker awaits this same promise, so a poisoned entry
  // would fail the whole document. Drop it so the next acquire reloads fresh.
  entry.proxy.catch(() => {
    if (cache.get(sourceId) === entry) cache.delete(sourceId)
  })
  cache.set(sourceId, entry)
  evictExcess()
  return entry
}

/**
 * Render one page of a source PDF to a PNG buffer, reusing a cached parsed
 * document when possible. The returned image is the page; orient / clean
 * / split / extract run on it downstream exactly as for a direct image upload.
 */
export async function extractSourcePage(
  sourceId: string,
  pageNumber: number,
  storage: BlobStorage,
  context: { noteSetId?: string } = {},
): Promise<PageImage> {
  return withSource(sourceId, storage, pdf => extractPageImage(pdf, pageNumber, context))
}

/** Reuse the upload proxy without rendering a plain PDF on a raw rerun. */
export function recoverScannerPage(sourceId: string, pageNumber: number, storage: BlobStorage, noteSetId: string) {
  return withSource(sourceId, storage, pdf => scannerPage(pdf, pageNumber, { noteSetId }))
}

async function withSource<T>(sourceId: string, storage: BlobStorage, read: (pdf: PDFDocumentProxy) => Promise<T>): Promise<T> {
  let lastErr: unknown
  for (let attempt = 0; attempt < MAX_LOAD_ATTEMPTS; attempt++) {
    const entry = acquire(sourceId, storage)
    entry.refs++
    let pdf: PDFDocumentProxy
    try {
      pdf = await entry.proxy
    } catch (err) {
      // The source load failed (the entry has already evicted itself via the
      // self-heal catch in acquire). Release our ref and retry with a fresh
      // load — a transient read timeout shouldn't fail this page permanently.
      lastErr = err
      entry.refs--
      if (entry.evicted) destroyWhenIdle(entry)
      continue
    }
    // Load succeeded — render the page. A render failure is page-specific (not a
    // poisoned source), so don't retry the load for it; let it propagate.
    try {
      return await read(pdf)
    } finally {
      entry.refs--
      if (entry.evicted) destroyWhenIdle(entry)
    }
  }
  throw lastErr
}

/** Test seam: drop all cached documents. */
export function __clearSourceCacheForTests(): void {
  for (const entry of cache.values()) {
    entry.evicted = true
    destroyWhenIdle(entry)
  }
  cache.clear()
}
