import { afterEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"
import { concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, degrees, PDFDocument, StandardFonts } from "pdf-lib"
import { scannerPage, renderScale, extractPageImage, openPdfDocument, type PDFDocumentProxy } from "./pdf-split.js"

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

  it("bounds oversized render canvases without downscaling A3", () => {
    expect(renderScale(842, 1191)).toBeCloseTo(400 / 72)
    expect(renderScale(1823, 2565) ** 2 * 1823 * 2565).toBeLessThanOrEqual(32_000_001)
    expect(renderScale(100, 10000) * 10000).toBeLessThanOrEqual(8192)
  })

  it("composites a tiny overlay at the large scan's native size", async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([1400, 1500])
    for (const [width, height, background] of [[1400, 1500, "white"], [8, 8, "black"]] as const) {
      const jpg = await sharp({ create: { width, height, channels: 3, background } }).jpeg().toBuffer()
      page.drawImage(await doc.embedJpg(jpg), { x: 0, y: 0, width, height })
    }
    pdf = await openPdfDocument(Buffer.from(await doc.save()))
    const { image } = await extractPageImage(pdf, 1)
    expect((await sharp(image).metadata()).width).toBe(1400)
    const pixel = await sharp(image).extract({ left: 4, top: 1496, width: 1, height: 1 }).raw().toBuffer()
    expect(pixel[0]).toBeLessThan(30)
  })

  it("keeps a scanner's one-bit foreground mask over a single background JPEG", async () => {
    const doc = await PDFDocument.load(await buildPdf())
    const page = doc.getPage(0)
    // Zero bits paint the left half black. One bits leave the paper visible.
    const mask = doc.context.stream(new Uint8Array(8).fill(0x0f), {
      Type: "XObject", Subtype: "Image", Width: 8, Height: 8, ImageMask: true, BitsPerComponent: 1,
    })
    const name = page.node.newXObject("foreground", doc.context.register(mask))
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(80, 0, 0, 80, 0, 0),
      drawObject(name), popGraphicsState())
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(80, 0, 0, 20, 0, 260),
      drawObject(name), popGraphicsState())
    pdf = await openPdfDocument(Buffer.from(await doc.save()))
    const recovered = await scannerPage(pdf, 1, {})
    expect(recovered?.scannerMasks).toBe(true)
    const header = await sharp(recovered!.foregroundHeader!).greyscale().raw().toBuffer()
    // The auxiliary crop contains foreground ink but no beige background.
    expect(header[40]).toBeLessThan(25)
    expect(header[260]).toBe(255)
    const image = recovered!.image
    const { data, info } = await sharp(image).resize(200, 280).greyscale().raw().toBuffer({ resolveWithObject: true })
    expect(data[240 * info.width + 20]).toBeLessThan(25)
    expect(data[240 * info.width + 60]).toBeGreaterThan(190)
  })

  it("leaves ordinary scanned and digital pages on the saved raw path", async () => {
    pdf = await openPdfDocument(await buildPdf())
    expect(await scannerPage(pdf, 1, {})).toBeNull()
    expect(await scannerPage(pdf, 2, {})).toBeNull()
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
