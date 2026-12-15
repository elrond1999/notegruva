import sharp from "sharp"
import { timed } from "@notegruva/telemetry"
import {
  definePDFJSModule,
  extractImages,
  getDocumentProxy,
  renderPageAsImage,
} from "unpdf"

const DPI_SCALE = 400 / 72
// A phone PDF can describe each camera pixel as a point. An additional
// overlay forces rendering, which at 400 dpi can then exceed 140 MP.
// Keep ordinary A4/A3 renders unchanged, and bound the canvas on a worker.
export function renderScale(width: number, height: number): number {
  return Math.min(DPI_SCALE, Math.sqrt(32_000_000 / (width * height)), 8192 / Math.max(width, height))
}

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
  scannerMasks?: boolean
  foregroundHeader?: Buffer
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
    const { embedded, nativeSize, scannerMasks } = await timed(
      { stage: "pdf-split", noteSetId: context.noteSetId, pageNumber, detail: { method: "embedded" } },
      () => tryExtractEmbeddedImage(pdf, pageNumber, view[2] - view[0], view[3] - view[1]),
    )
    if (embedded) return { image: embedded, longSideMm }

    // Awaited here, so the page is released only after the render is done.
    const scale = nativeSize && userUnit === 1 ? 1 : renderScale((view[2] - view[0]) * userUnit, (view[3] - view[1]) * userUnit)
    const image = await timed(
      { stage: "pdf-split", noteSetId: context.noteSetId, pageNumber, detail: { method: "render", dpi: Math.round(scale * 72) } },
      () => renderPage(pdf, pageNumber, scale),
    )
    if (!scannerMasks) return { image, longSideMm }
    const foregroundHeader = await renderHeader(pdf, pageNumber, scale).catch(() => undefined)
    return { image, longSideMm, scannerMasks, foregroundHeader }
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
 * For composite pages, report whether to render at native scan resolution.
 */
async function tryExtractEmbeddedImage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  width: number,
  height: number,
): Promise<{ embedded?: Buffer; nativeSize?: boolean; scannerMasks?: boolean }> {
  let images: Awaited<ReturnType<typeof extractImages>>
  try {
    images = await extractImages(pdf, pageNumber)
  } catch {
    return {}
  }

  // unpdf counts only paintImageXObject. A scanner can store the whole
  // foreground (including part names and dynamics) as separate 1-bit masks.
  // Inspect the same cached operator list before returning a bare raster.
  const layers = images.length === 1 ? await inspectLayers(pdf, pageNumber) : undefined
  if (!layers || layers.composite) {
    // Composite the overlays, but do not magnify a full-page phone scan
    // whose pixel dimensions already match its (oversized) PDF frame.
    const nativeSize = width * height > 2_000_000 && width * height <= 32_000_000
      && Math.max(width, height) <= 8192
      && images.some(img => img.width === width && img.height === height)
    return { nativeSize, scannerMasks: layers?.scannerMasks }
  }

  const img = images[0]
  const embedded = await sharp(Buffer.from(img.data), {
    raw: {
      width: img.width,
      height: img.height,
      channels: img.channels,
    },
  })
    .png()
    .toBuffer()
  return { embedded }
}

/** Avoid rasterizing ordinary PDFs on raw reruns. */
export async function scannerPage(pdf: PDFDocumentProxy, pageNumber: number, context: { noteSetId?: string }) {
  try {
    if ((await inspectLayers(pdf, pageNumber)).scannerMasks) {
      return extractPageImage(pdf, pageNumber, context)
    }
  } catch {
    // The caller can still use the saved raw page.
  }
  await releasePage(pdf, pageNumber)
  return null
}

async function inspectLayers(pdf: PDFDocumentProxy, pageNumber: number) {
  const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs")
  const page = await pdf.getPage(pageNumber)
  const { fnArray, argsArray } = await page.getOperatorList()
  const overlays = new Set([
    OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat,
    OPS.paintSolidColorImageMask, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup,
    OPS.paintImageXObjectRepeat, OPS.showText, OPS.showSpacedText, OPS.nextLineShowText,
    OPS.nextLineSetSpacingShowText, OPS.shadingFill,
  ])
  // A clip-only path is common around a full-page scan and paints nothing.
  const composite = fnArray.some((op, i) => overlays.has(op) ||
    (op === OPS.constructPath && argsArray[i]?.[0] !== OPS.endPath))
  const masks = new Set([OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat])
  const scannerMasks = fnArray.filter(op => op === OPS.paintImageXObject).length === 1 &&
    fnArray.some(op => masks.has(op)) &&
    !fnArray.some((op, i) => (overlays.has(op) && !masks.has(op)) ||
      (op === OPS.constructPath && argsArray[i]?.[0] !== OPS.endPath))
  return { composite, scannerMasks }
}

// Keep the PDF graphics state, clipping and transforms. Skip only the backing
// photograph, on a separate small canvas that never becomes a displayed scan.
async function renderHeader(pdf: PDFDocumentProxy, pageNumber: number, scale: number) {
  const page = await pdf.getPage(pageNumber)
  if (page.rotate !== 0) return
  const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs")
  const { fnArray } = await page.getOperatorList()
  const base = fnArray.indexOf(OPS.paintImageXObject)
  if (base < 0 || base !== fnArray.lastIndexOf(OPS.paintImageXObject)) return
  const { createCanvas } = await import("@napi-rs/canvas")
  const viewport = page.getViewport({ scale: Math.min(scale, 300 / 72) })
  const canvas = createCanvas(Math.min(3200, Math.ceil(viewport.width)), Math.min(900, Math.ceil(viewport.height * 0.16)))
  await page.render({
    canvas: canvas as unknown as HTMLCanvasElement,
    canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D,
    viewport,
    operationsFilter: (index: number) => index !== base,
  }).promise
  return canvas.toBuffer("image/png")
}

/**
 * Render a page at up to 400 DPI as a fallback for non-scanned PDF pages.
 * Uses @napi-rs/canvas under the hood (already in the deploy tree).
 */
async function renderPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
): Promise<Buffer> {
  const arrayBuffer = await renderPageAsImage(pdf, pageNumber, {
    scale,
    canvasImport: () => import("@napi-rs/canvas"),
  })
  return Buffer.from(arrayBuffer)
}
