import sharp from "sharp"
import { timed } from "@notegruva/telemetry"
import {
  definePDFJSModule,
  extractImages,
  getDocumentProxy,
  renderPageAsImage,
} from "unpdf"

const DPI_SCALE = 400 / 72

let pdfjsReady: Promise<void> | null = null

/**
 * Point unpdf at the official pdfjs-dist build once per process.
 * The serverless build it ships with can parse PDFs but doesn't support
 * canvas-based rendering, which we need for the fallback path.
 */
function ensurePdfjsConfigured(): Promise<void> {
  if (!pdfjsReady) {
    // Node needs the legacy build — the default build relies on browser-only
    // hashing APIs that fail on a cold Node runtime.
    pdfjsReady = definePDFJSModule(() => import("pdfjs-dist/legacy/build/pdf.mjs"))
  }
  return pdfjsReady
}

export type PDFDocumentProxy = Awaited<ReturnType<typeof getDocumentProxy>>

/**
 * Open a PDF document proxy from raw bytes. pdfjs transfers ownership of the
 * typed array during parsing, so we hand it a fresh copy. The caller owns the
 * returned proxy and must `await pdf.destroy()` when done.
 */
export async function openPdfDocument(pdfBuffer: Buffer): Promise<PDFDocumentProxy> {
  await ensurePdfjsConfigured()
  return getDocumentProxy(new Uint8Array(pdfBuffer))
}

/**
 * Page count only — parses the PDF structure but decodes no images, so it's
 * cheap and memory-light even for a large scanned PDF. Used by the thin web
 * upload path to size the per-page fan-out without rendering anything.
 */
export async function getPdfPageCount(pdfBuffer: Buffer): Promise<number> {
  const pdf = await openPdfDocument(pdfBuffer)
  try {
    return pdf.numPages
  } finally {
    await pdf.destroy()
  }
}

export interface PageImage {
  image: Buffer
  /** The page's longer side on paper, which the pixels alone do not tell. The
   *  longer side, so it holds whichever way the page is turned. */
  longSideMm: number
}

const MM_PER_POINT = 25.4 / 72

/**
 * Turn one PDF page into a PNG buffer, with its size on paper: extract the embedded raster (the fast
 * path for scanned pages) or fall back to a 400-DPI render. This is the unit a
 * worker runs for its claimed page row — the heavy per-page work that used to
 * happen up front on the web tier.
 *
 * The page is released once its PNG is out, see `releasePage`.
 */
export async function extractPageImage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  context: { noteSetId?: string } = {},
): Promise<PageImage> {
  try {
    const { view, userUnit } = await pdf.getPage(pageNumber)
    const longSideMm = Math.max(view[2] - view[0], view[3] - view[1]) * userUnit * MM_PER_POINT
    const embedded = await timed(
      { stage: "pdf-split", noteSetId: context.noteSetId, pageNumber, detail: { method: "embedded" } },
      () => tryExtractEmbeddedImage(pdf, pageNumber),
    )
    if (embedded) return { image: embedded, longSideMm }

    // Awaited here, so the page is released only after the render is done.
    const image = await timed(
      { stage: "pdf-split", noteSetId: context.noteSetId, pageNumber, detail: { method: "render", dpi: Math.round(DPI_SCALE * 72) } },
      () => renderPage(pdf, pageNumber),
    )
    return { image, longSideMm }
  } finally {
    await releasePage(pdf, pageNumber)
  }
}

/**
 * Drop what pdfjs keeps for a page: its decoded images and operator list.
 * pdfjs holds them until the whole document is destroyed, and a worker keeps
 * source PDFs open across pages (`lib/source-cache.ts`), so without this every
 * page it extracts stays in memory: 26 MB for an A4 colour scan at 300 DPI.
 * On 2026-11-09 that OOM-killed 8 GB workers 5 to 14 pages into each run. The
 * page can still be extracted again later; pdfjs decodes it anew.
 */
async function releasePage(pdf: PDFDocumentProxy, pageNumber: number): Promise<void> {
  try {
    const page = await pdf.getPage(pageNumber)
    page.cleanup()
  } catch {
    // The page never opened, so there is nothing to release.
  }
}

/**
 * Try to extract the single embedded raster image from a scanned PDF page.
 * Returns the PNG buffer if the page contains exactly one image (the signal
 * for a scanned page), otherwise null so the caller falls back to rendering.
 */
async function tryExtractEmbeddedImage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<Buffer | null> {
  let images: Awaited<ReturnType<typeof extractImages>>
  try {
    images = await extractImages(pdf, pageNumber)
  } catch {
    return null
  }

  if (images.length !== 1) return null

  const img = images[0]
  return sharp(Buffer.from(img.data), {
    raw: {
      width: img.width,
      height: img.height,
      channels: img.channels,
    },
  })
    .png()
    .toBuffer()
}

/**
 * Render a page at 400 DPI as a fallback for non-scanned PDF pages.
 * Uses @napi-rs/canvas under the hood (already in the deploy tree).
 */
async function renderPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<Buffer> {
  const arrayBuffer = await renderPageAsImage(pdf, pageNumber, {
    scale: DPI_SCALE,
    canvasImport: () => import("@napi-rs/canvas"),
  })
  return Buffer.from(arrayBuffer)
}
