// Fill `files.scan_cut` for pages the scan check never saw (docs/spec.md,
// *Scan check*). With --recheck, update or clear existing marks too.
//
// Re-reads each page from its source PDF, the same way a worker gets the page
// as it came in (`extractPageImage`), and runs `detectScanCut` on it. Pages
// with no source PDF (single image uploads, voice slices) are skipped. Sends no
// email. A dry run by default:
//
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-scan-cut.mts <noteSetId>
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-scan-cut.mts <noteSetId> --write
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-scan-cut.mts <noteSetId> --recheck --write
//
// Then "Kjør på nytt → Analyse" on the set, so the dedupe steps see the marks.

import { detectScanCut, type ScanCut } from "../../../packages/core/src/clean/scan-cut.js"
import { extractPageImage, openPdfDocument, type PDFDocumentProxy } from "../src/lib/pdf-split.js"
import { getStorage } from "../src/lib/storage/index.js"
import { isScanCut } from "../src/lib/scan-cut-rules.js"

const write = process.argv.includes("--write")
const recheck = process.argv.includes("--recheck")
const noteSetId = process.argv.slice(2).find((a) => !a.startsWith("--"))
if (!noteSetId) {
  console.error("usage: backfill-scan-cut.mts <noteSetId> [--recheck] [--write]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, noteSets } = await import("../src/db/schema.js")
const { and, asc, eq, isNotNull, isNull, sql } = await import("drizzle-orm")

const [set] = await db.select({ storageMode: noteSets.storageMode }).from(noteSets).where(eq(noteSets.id, noteSetId))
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
    scanCut: files.scanCut,
  })
  .from(files)
  .where(
    and(
      eq(files.noteSetId, noteSetId),
      recheck ? undefined : isNull(files.scanCut),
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
let changed = 0
let cleared = 0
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
      if (cut) {
        found += 1
        edges.set(cut.edge, (edges.get(cut.edge) ?? 0) + 1)
      } else {
        clean += 1
      }
      const previous = isScanCut(page.scanCut) ? page.scanCut : null
      if (cut?.edge === previous?.edge && cut?.gap === previous?.gap) continue
      if (write) {
        const updated = await db.transaction(async (tx) => {
          const unchanged = page.scanCut == null
            ? isNull(files.scanCut)
            : sql`${files.scanCut} = ${JSON.stringify(page.scanCut)}::jsonb`
          const [updated] = await tx.update(files).set({ scanCut: cut })
            .where(and(eq(files.id, page.id), eq(files.noteSetId, noteSetId), unchanged))
            .returning({ id: files.id })
          if (!updated) return false

          // Only replace the mark on slices that still carry the old sheet's mark.
          if (previous) {
            await tx.update(files).set({ scanCut: cut ? { ...cut, sheet: page.id } : null })
              .where(and(
                eq(files.noteSetId, noteSetId),
                sql`${files.scanCut} = ${JSON.stringify({ ...previous, sheet: page.id })}::jsonb`,
              ))
          }
          return true
        })
        if (!updated) continue
      }
      changed += 1
      if (!cut && previous) cleared += 1
    }
  } finally {
    await pdf.destroy()
  }
  const summary = [...edges].map(([edge, n]) => `${n} ${edge}`).join(", ") || "none"
  const created = pages[0]?.createdAt.toISOString().slice(0, 16)
  console.log(`source ${sourceId} (${created}, ${pages.length} pages): cut ${summary}`)
}

console.log(
  `${write ? "checked" : "dry run"}: ${found} cut, ${clean} not cut, ${failed} failed. ` +
  `${changed} changed marks (${cleared} cleared${write ? "" : " on write"}).`,
)
process.exit(failed > 0 ? 1 : 0)
