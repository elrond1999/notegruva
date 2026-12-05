// Does a worker's memory grow page by page while it renders one cached source
// PDF? Opens a PDF once (like lib/source-cache.ts keeps it), runs the real
// extractPageImage (lib/pdf-split.ts) on each page in turn, forces a GC and
// prints RSS after every page. Read-only; no DB, no uploads.
//
//   cd apps/web && node --expose-gc --import tsx ../../.claude/skills/diagnose/source-pdf-memory.mts [opts] [file.pdf]
//
//   file.pdf        a real scan; without it a synthetic one is built (pdf-lib):
//   --pages N       synthetic page count (default 20)
//   --size WxH      synthetic page image in pixels (default 2480x3508, A4 at 300 DPI, colour)
//   --cleanup       also call page.cleanup() here; extractPageImage does it itself since
//                   2026-11-09, so the flag only matters when measuring older code
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { openPdfDocument, extractPageImage } from "../../../apps/web/src/lib/pdf-split.ts"

// Bare imports would resolve from this skill folder, which has no node_modules;
// take sharp and pdf-lib from apps/web (the cwd) instead.
const requireFromWeb = createRequire(`${process.cwd()}/package.json`)
const sharp = requireFromWeb("sharp") as typeof import("sharp")
const { PDFDocument } = requireFromWeb("pdf-lib") as typeof import("pdf-lib")

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const cleanup = args.includes("--cleanup")
const pages = Number(flag("--pages") ?? 20)
const [w, h] = (flag("--size") ?? "2480x3508").split("x").map(Number)
// The PDF is the one argument that ends in .pdf and is not the value of --pages / --size.
const file = args.find((a, i) => a.endsWith(".pdf") && args[i - 1] !== "--pages" && args[i - 1] !== "--size")

const mb = (n: number): string => `${Math.round(n / 1e6)} MB`
const gc = (globalThis as { gc?: () => void }).gc
if (!gc) console.warn("run with node --expose-gc for stable numbers")

async function syntheticPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let p = 0; p < pages; p++) {
    // Different noise per page, so pdfjs cannot share one decoded image.
    const jpg = await sharp({
      create: { width: w, height: h, channels: 3, background: { r: 240, g: 238, b: 230 }, noise: { type: "gaussian", mean: 200 + (p % 20), sigma: 25 } },
    })
      .jpeg({ quality: 40 })
      .toBuffer()
    const img = await doc.embedJpg(jpg)
    const page = doc.addPage([595, 842])
    page.drawImage(img, { x: 0, y: 0, width: 595, height: 842 })
  }
  return Buffer.from(await doc.save())
}

const pdfBuf = file ? readFileSync(file) : await syntheticPdf()
console.log(`${file ?? `synthetic ${pages} pages ${w}x${h}`}: ${mb(pdfBuf.length)} on disk, cleanup=${cleanup}`)
gc?.()
const start = process.memoryUsage().rss
console.log(`start rss ${mb(start)}`)

const pdf = await openPdfDocument(pdfBuf)
for (let n = 1; n <= pdf.numPages; n++) {
  const png = await extractPageImage(pdf, n)
  if (cleanup) (await pdf.getPage(n)).cleanup()
  gc?.()
  const m = process.memoryUsage()
  console.log(`page ${String(n).padStart(2)}: png ${mb(png.length)}  rss ${mb(m.rss)} (+${mb(m.rss - start)})  external ${mb(m.external)}  arrayBuffers ${mb(m.arrayBuffers)}`)
}
await pdf.destroy()
gc?.()
console.log(`after destroy rss ${mb(process.memoryUsage().rss)}`)
