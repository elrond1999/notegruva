import { afterEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"
import { degrees, PDFDocument, StandardFonts } from "pdf-lib"
import { extractPageImage, openPdfDocument, type PDFDocumentProxy } from "./pdf-split.js"

/** Page 1 is a "scan" (one embedded JPEG); page 2 has only text, so it renders. */
async function buildPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const jpg = await sharp({
    create: { width: 200, height: 280, channels: 3, background: { r: 230, g: 225, b: 210 } },
  })
    .jpeg()
    .toBuffer()
  const scan = doc.addPage([200, 280])
  scan.drawImage(await doc.embedJpg(jpg), { x: 0, y: 0, width: 200, height: 280 })
  const text = doc.addPage([100, 100])
  text.drawText("Notegruva", { x: 10, y: 50, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) })
  return Buffer.from(await doc.save())
}

describe("extractPageImage", () => {
  let pdf: PDFDocumentProxy | null = null

  afterEach(async () => {
    vi.restoreAllMocks()
    await pdf?.destroy()
    pdf = null
  })

  it("releases a scanned page once its image is extracted", async () => {
    pdf = await openPdfDocument(await buildPdf())
    // pdfjs hands out the same page object for every getPage call on a document.
    const cleanup = vi.spyOn(await pdf.getPage(1), "cleanup")

    const { image: png, longSideMm } = await extractPageImage(pdf, 1)

    expect((await sharp(png).metadata()).width).toBe(200)
    expect(longSideMm).toBeCloseTo((280 * 25.4) / 72)
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it("releases a page that had to be rendered, after the render", async () => {
    pdf = await openPdfDocument(await buildPdf())
    const cleanup = vi.spyOn(await pdf.getPage(2), "cleanup")

    const { image: png } = await extractPageImage(pdf, 2)

    // 100 pt at 400 DPI.
    expect((await sharp(png).metadata()).width).toBe(Math.floor((100 * 400) / 72))
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it("extracts the same page again after it was released", async () => {
    pdf = await openPdfDocument(await buildPdf())

    const first = await extractPageImage(pdf, 1)
    const second = await extractPageImage(pdf, 1)

    expect(second.image.equals(first.image)).toBe(true)
  })

  it("gives the same long side for a page that is turned", async () => {
    const doc = await PDFDocument.load(await buildPdf())
    doc.getPage(0).setRotation(degrees(90))
    pdf = await openPdfDocument(Buffer.from(await doc.save()))

    expect((await extractPageImage(pdf, 1)).longSideMm).toBeCloseTo((280 * 25.4) / 72)
  })
})
