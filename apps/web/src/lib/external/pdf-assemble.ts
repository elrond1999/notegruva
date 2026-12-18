/**
 * Build A4 portrait PDFs from PNG buffers, fit-to-page with white background.
 * Used to convert cleaned PNGs into the PDF format Styreportalen demands.
 * See `docs/specs/third-party-ingest-styreportalen.md#pdf-page-size`.
 */
import { PDFDocument } from "pdf-lib"
import sharp from "sharp"

const A4_WIDTH = 595.28
const A4_HEIGHT = 841.89

export interface PdfPageInput {
  /** Read on demand so downloading a full set holds only one PNG at a time. */
  png: Buffer | (() => Promise<Buffer>)
}

export interface PdfProcessingLimits {
  limitInputPixels: number
  timeoutSeconds: number
}

export async function assemblePdf(pages: ReadonlyArray<PdfPageInput>, limits?: PdfProcessingLimits): Promise<Buffer> {
  if (pages.length === 0) {
    throw new Error("assemblePdf: at least one page is required")
  }
  const doc = await PDFDocument.create()
  for (const page of pages) {
    // Convert PNG → JPEG before embedding. pdf-lib's PNG path produced
    // files that the portal's in-browser preview / "Last ned" / "Skriv ut"
    // pipeline couldn't open, even with `useObjectStreams: false` and a
    // classic xref. JPEG goes in via `/Filter /DCTDecode` which is the
    // most universally supported PDF image filter.
    // Flatten any alpha onto white so transparent regions don't render
    // black, and disable chroma subsampling so musical notation stays
    // crisp.
    const image = sharp(typeof page.png === "function" ? await page.png() : page.png,
      { limitInputPixels: limits?.limitInputPixels })
    if (limits) image.timeout({ seconds: limits.timeoutSeconds })
    const jpeg = await image
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
      .toBuffer()
    const pageDoc = doc.addPage([A4_WIDTH, A4_HEIGHT])
    const img = await doc.embedJpg(jpeg)
    const scale = Math.min(A4_WIDTH / img.width, A4_HEIGHT / img.height)
    const drawWidth = img.width * scale
    const drawHeight = img.height * scale
    const x = (A4_WIDTH - drawWidth) / 2
    const y = (A4_HEIGHT - drawHeight) / 2
    pageDoc.drawImage(img, { x, y, width: drawWidth, height: drawHeight })
  }
  // `useObjectStreams: false` forces a classic uncompressed xref table
  // (PDF 1.4 style) instead of pdf-lib's default `/Type /XRef` stream.
  // Wider reader compatibility at the cost of a slightly larger file.
  const bytes = await doc.save({ useObjectStreams: false })
  const verify = await PDFDocument.load(bytes)
  if (verify.getPageCount() === 0) {
    throw new Error("assemblePdf: produced a 0-page PDF")
  }
  return Buffer.from(bytes)
}
