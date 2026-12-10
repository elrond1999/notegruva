// Fill `files.scan_cut` for pages the scan check never saw (docs/spec.md,
// *Scan check*). The check shipped on 2026-11-05, so pages processed before
// then have none, and the set page cannot warn about them. Both dedupe steps
// also use the mark to keep a complete rescan visible over a cut page.
//
// Re-reads each page from its source PDF, the same way a worker gets the page
// as it came in (`extractPageImage`), and runs `detectScanCut` on it. Pages
// with no source PDF (single image uploads, voice slices) are skipped. Sends no
// email. A dry run by default:
//
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-scan-cut.mts <noteSetId>
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-scan-cut.mts <noteSetId> --write
//
// Then "Kjør på nytt → Analyse" on the set, so the dedupe steps see the marks.

import { detectScanCut, type ScanCut } from "../../../packages/core/src/clean/scan-cut.js"
import { extractPageImage, openPdfDocument, type PDFDocumentProxy } from "../src/lib/pdf-split.js"
import { getStorage } from "../src/lib/storage/index.js"

const write = process.argv.includes("--write")
const noteSetId = process.argv.slice(2).find((a) => a !== "--write")
if (!noteSetId) {
  console.error("usage: backfill-scan-cut.mts <noteSetId> [--write]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, noteSets } = await import("../src/db/schema.js")
const { and, asc, eq, isNotNull, isNull } = await import("drizzle-orm")

const [set] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
if (!set) {
  console.error(`note set ${noteSetId} not found`)
  process.exit(1)
}
const storage = getStorage(set.storageMode)

const rows = await db
  .select({
    id: files.id,
    sortOrder: files.sortOrder,
    createdAt: files.createdAt,
    sourceId: files.sourceId,
    sourcePageNumber: files.sourcePageNumber,
  })
  .from(files)
  .where(
    and(
      eq(files.noteSetId, noteSetId),
      isNull(files.scanCut),
      isNotNull(files.sourceId),
      isNotNull(files.sourcePageNumber),
    ),
  )
  .orderBy(asc(files.sourceId), asc(files.sourcePageNumber))

const bySource = new Map<string, typeof rows>()
for (const row of rows) {
  if (!row.sourceId) continue
  bySource.set(row.sourceId, [...(bySource.get(row.sourceId) ?? []), row])
}

let found = 0
let clean = 0
let failed = 0
for (const [sourceId, pages] of bySource) {
  let pdf: PDFDocumentProxy
  try {
    pdf = await openPdfDocument(await storage.read(sourceId, "source"))
  } catch (err) {
    failed += pages.length
    console.error(`source ${sourceId}: ${err instanceof Error ? err.message : String(err)}`)
    continue
  }
  const edges = new Map<string, number>()
  try {
    for (const page of pages) {
      let cut: ScanCut | null
      try {
        const { image, longSideMm } = await extractPageImage(pdf, page.sourcePageNumber ?? 0)
        cut = await detectScanCut(image, longSideMm)
      } catch (err) {
        failed += 1
        console.error(`  file ${page.id}: ${err instanceof Error ? err.message : String(err)}`)
        continue
      }
      if (!cut) {
        clean += 1
        continue
      }
      found += 1
      edges.set(cut.edge, (edges.get(cut.edge) ?? 0) + 1)
      if (write) await db.update(files).set({ scanCut: cut }).where(eq(files.id, page.id))
    }
  } finally {
    await pdf.destroy()
  }
  const summary = [...edges].map(([edge, n]) => `${n} ${edge}`).join(", ") || "none"
  const created = pages[0]?.createdAt.toISOString().slice(0, 16)
  console.log(`source ${sourceId} (${created}, ${pages.length} pages): cut ${summary}`)
}

console.log(
  `${write ? "wrote" : "dry run, would write"} ${found} cut pages; ${clean} not cut, ${failed} failed`,
)
process.exit(failed > 0 ? 1 : 0)
