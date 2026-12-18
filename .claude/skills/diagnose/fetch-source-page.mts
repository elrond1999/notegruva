// Download a source PDF from blob storage and render one page the way a worker
// does (extractPageImage in lib/pdf-split.ts), for page-memory.mts and friends.
// Read-only: it only reads the `source` blob.
//
//   cd apps/web && npx tsx --env-file=.env.local ../../.claude/skills/diagnose/fetch-source-page.mts <sourceId> <page> <outDir>
//
// <sourceId> and <page> are files.source_id and files.source_page_number. Writes
// <outDir>/source.pdf and <outDir>/page-<page>.png. `pdfimages -list source.pdf`
// then shows each page's pixel size and DPI.
//
// Both files show the page as scanned, staves and all. They are input for the
// local tools (probe-orient.mts, page-memory.mts). An agent must not open
// them, and the Read gate refuses to: to look at the page, run
// `mask-page.mts <outDir>/page-<page>.png` and open the masked copy.
import { writeFileSync } from "node:fs"
import { getStorage } from "../../../apps/web/src/lib/storage/index.ts"
import { openPdfDocument, extractPageImage } from "../../../apps/web/src/lib/pdf-split.ts"

const [sourceId, page, outDir] = process.argv.slice(2)
if (!sourceId || !Number.isInteger(Number(page)) || Number(page) < 1 || !outDir) {
  console.error("usage: fetch-source-page.mts <sourceId> <page> <outDir>")
  process.exit(2)
}
const pdfBuffer = await getStorage("remote").read(sourceId, "source", 120_000)
writeFileSync(`${outDir}/source.pdf`, pdfBuffer)
const pdf = await openPdfDocument(pdfBuffer)
console.log("pages", pdf.numPages, "pdf bytes", pdfBuffer.length)
const { image: png } = await extractPageImage(pdf, Number(page), {})
writeFileSync(`${outDir}/page-${page}.png`, png)
console.log(`wrote ${outDir}/page-${page}.png (${png.length} bytes)`)
