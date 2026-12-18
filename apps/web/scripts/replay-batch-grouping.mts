// Replay the grouping of one real ingest batch: print the title, page type
// (a `*` marks a page with a credit, which is what makes a cover a title
// page), arrangers, footer fingerprints and running titles (after `~`) the parse stage reads
// on every page, file by file, and the groups `groupPages` makes of them. Read-only. Use it when a batch
// was sorted wrong (a song split in two, two songs merged).
//
// Run: cd apps/web && npx tsx --env-file=.env.local scripts/replay-batch-grouping.mts <batchId> [<batchId> ...]
//
// `--save <file>` also writes what was read (every page's evidence, the
// title hint, the set each page sits in) as JSON, and `--load <file>`
// replays such a file with no database. Save each batch once, then compare
// a grouping change over all of them offline (the `diagnose` skill,
// *Measuring a grouping change*). The file holds page titles read by OCR.
//
// Several ids: the last one is the batch being grouped, the ones before it
// are earlier batches whose pages are fed in the way production feeds
// unsorted pages (`earlier`: placed with evidence only, never by scan
// order). Every page of an earlier batch is fed, also the ones production
// has placed since. The title hint is the last batch's.

import { groupPages, hasAnyCredit, runningTitles, type DocumentEvidence } from "@notegruva/core/pipeline"
import type { OcrLine } from "@notegruva/core/pipeline"
import { executeParseStage } from "@notegruva/core/pipeline/stages/parse-stage"
import { footerFingerprints, marginFingerprints, type Clef, type MarginLine, type TurnedLine } from "@notegruva/parser"

import { readFileSync, writeFileSync } from "node:fs"

const args = process.argv.slice(2)
const flag = (name: string): string | null => {
  const i = args.indexOf(name)
  if (i < 0) return null
  const [, value] = args.splice(i, 2)
  if (value === undefined) {
    console.error(`${name} needs a file`)
    process.exit(1)
  }
  return value
}
const savePath = flag("--save")
const loadPath = flag("--load")
const batchIds = args
if (batchIds.length === 0 && !loadPath) {
  console.error("usage: replay-batch-grouping.mts [--save <file>] <batchId> [<batchId> ...] | --load <file>")
  process.exit(1)
}

interface SavedBatch {
  batchIds: string[]
  titleHint: string | null
  documents: Array<{ id: string; name: string; earlier: boolean }>
  evidence: DocumentEvidence[]
  setOf: Array<[string, string]>
}

if (loadPath) {
  const saved = JSON.parse(readFileSync(loadPath, "utf8")) as SavedBatch
  report(saved.documents, saved.evidence, new Map(saved.setOf), saved.titleHint)
  process.exit(0)
}

const { db } = await import("../src/db/index.js")
const { files, ingestBatchDocuments, ingestBatches, stageRuns } = await import("../src/db/schema.js")
const { and, asc, eq, inArray, sql } = await import("drizzle-orm")

let titleHint: string | null = null
const documents: Array<{ id: string; name: string; earlier: boolean }> = []
for (const batchId of batchIds) {
  const earlier = batchId !== batchIds.at(-1)
  const batch = await db.query.ingestBatches.findFirst({ where: eq(ingestBatches.id, batchId) })
  if (!batch) {
    console.error(`no batch ${batchId}`)
    process.exit(1)
  }
  titleHint = batch.titleHint
  const rows = await db
    .select({ id: ingestBatchDocuments.id, name: ingestBatchDocuments.name })
    .from(ingestBatchDocuments)
    .where(eq(ingestBatchDocuments.batchId, batchId))
    .orderBy(asc(ingestBatchDocuments.sortStart))
  documents.push(...rows.map((row) => ({ ...row, earlier })))
}

const evidence: DocumentEvidence[] = []
const setOf = new Map<string, string>()
for (const doc of documents) {
  const rows = await db
    .select({ id: files.id, noteSetId: files.noteSetId })
    .from(files)
    .where(eq(files.batchDocumentId, doc.id))
    .orderBy(asc(files.sortOrder))
  for (const row of rows) setOf.set(row.id, row.noteSetId)
  const runs =
    rows.length === 0
      ? []
      : await db
          .select({ fileId: stageRuns.fileId, result: stageRuns.result })
          .from(stageRuns)
          .where(
            and(
              eq(stageRuns.stage, "extract"),
              eq(stageRuns.status, "done"),
              inArray(stageRuns.fileId, rows.map((r) => r.id)),
              sql`${stageRuns.fileId} IS NOT NULL`,
            ),
          )
  const parsed = await executeParseStage({
    files: runs.flatMap((run) => {
      const r = run.result as { ocrText?: string; lines?: OcrLine[]; rawLines?: OcrLine[]; pageHeight?: number; detectedClef?: Clef; turnedLines?: TurnedLine[] } | null
      return run.fileId && r
        ? [{ fileId: run.fileId, ocrText: r.ocrText ?? "", lines: r.lines ?? [], rawLines: r.rawLines, pageHeight: r.pageHeight ?? 0, detectedClef: r.detectedClef, turnedLines: r.turnedLines }]
        : []
    }),
  })
  const byFile = new Map(parsed.results.map((p) => [p.fileId, p.parseResult]))
  const footers = new Map(
    runs.map((run) => {
      const r = run.result as { rawLines?: OcrLine[]; pageHeight?: number; marginLines?: MarginLine[] } | null
      return [
        run.fileId,
        [...footerFingerprints(r?.rawLines ?? [], r?.pageHeight ?? 0), ...marginFingerprints(r?.marginLines ?? [])],
      ]
    }),
  )
  const running = new Map(
    runs.map((run) => {
      const r = run.result as { rawLines?: OcrLine[]; pageHeight?: number } | null
      return [run.fileId, runningTitles(r?.rawLines ?? [], r?.pageHeight ?? 0)]
    }),
  )
  evidence.push({
    id: doc.id,
    earlier: doc.earlier,
    pages: rows.map((row) => {
      const p = byFile.get(row.id)
      return {
        id: row.id,
        title: p?.title ?? "",
        pageType: p?.pageType ?? null,
        arrangers: p?.credits.arrangers ?? [],
        credited: p ? hasAnyCredit(p.credits) : false,
        fingerprints: footers.get(row.id) ?? [],
        runningTitles: running.get(row.id) ?? [],
      }
    }),
  })
}

if (savePath) {
  const saved: SavedBatch = { batchIds, titleHint, documents, evidence, setOf: [...setOf] }
  writeFileSync(savePath, JSON.stringify(saved))
}
report(documents, evidence, setOf, titleHint)
process.exit(0)

function report(
  documents: Array<{ name: string }>,
  evidence: DocumentEvidence[],
  setOf: Map<string, string>,
  titleHint: string | null,
): void {
  const groups = groupPages(evidence, { titleHint })
  const groupOf = new Map<string, number>()
  groups.forEach((g, i) => g.pageIds.forEach((id) => groupOf.set(id, i)))

  for (const [i, doc] of evidence.entries()) {
    console.log(`\n== ${documents[i].name} (${doc.pages.length} pages)`)
    for (const page of doc.pages) {
      console.log(
        `  g${groupOf.get(page.id)}  ${((page.pageType ?? "-") + (page.credited ? "*" : "")).padEnd(10)} ${JSON.stringify(page.title).padEnd(40)} ` +
          `${page.arrangers.join(", ").padEnd(20)} ${(page.fingerprints ?? []).join(" ").padEnd(32)} set=${setOf.get(page.id)}` +
          ((page.runningTitles?.length ?? 0) > 0 ? `  ~ ${page.runningTitles?.join(" | ")}` : ""),
      )
    }
  }
  console.log("\ngroups:")
  groups.forEach((g, i) =>
    console.log(
      `  g${i}: ${g.pageIds.length} pages, title=${JSON.stringify(g.title)}, arrangers=${g.arrangers.join(", ")}` +
        (g.unsure ? `  (stays unsorted: ${g.unsure}, titles=${JSON.stringify(g.titles)})` : ""),
    ),
  )
}
