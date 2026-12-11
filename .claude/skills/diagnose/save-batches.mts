/**
 * Save every batch for `compare-grouping.mts` from ONE read-only export, with
 * no database client: the same files `replay-batch-grouping.mts --save` writes
 * (the evidence grouping reads: titles, page types, credits, footers, running
 * titles; no page images), built with today's parser.
 *
 *   npx tsx .claude/skills/diagnose/save-batches.mts sql      # prints the export query
 *   .claude/skills/diagnose/prod-sql.sh --csv "<query>" > <dir>/batch-pages.csv
 *   npx tsx .claude/skills/diagnose/save-batches.mts <dir>/batch-pages.csv <dir>
 *
 * Put <dir> in the scratchpad: the export holds the OCR text of every page
 * (34 MB for 6,900 pages on 2026-12-10), store watermarks with buyers' names
 * included, and the saved files hold production ids.
 *
 * Each batch is saved alone: the unsorted pages of earlier batches are not fed
 * in as production does. `--earlier <dir2>` also writes, into <dir2>, each
 * batch together with the pages that the batches before it (same org) leave
 * unsorted when replayed alone with today's code, marked `earlier`. Use it for
 * a rule about pages from earlier batches. `--grouper <group-pages.ts>` lets
 * another version of the code decide what is left unsorted (the old one, to
 * see what a new rule does to the pages that wait today).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { footerFingerprints, marginFingerprints } from "../../../packages/parser/src/index.js"
import type { Clef, MarginLine } from "../../../packages/parser/src/index.js"
import { groupPages, hasAnyCredit } from "../../../packages/core/src/pipeline/group-pages.js"
import type { DocumentEvidence } from "../../../packages/core/src/pipeline/group-pages.js"
import { runningTitles } from "../../../packages/core/src/pipeline/running-titles.js"
import { executeParseStage } from "../../../packages/core/src/pipeline/stages/parse-stage.js"
import type { OcrLine } from "../../../packages/core/src/pipeline/stages/extract-stage.js"

const SQL = `select jsonb_build_object('id', f.id, 'batch', b.id, 'org', n.org_id, 'made', b.created_at, 'hint', b.title_hint, 'doc', d.id, 'docName', d.name, 'set', f.note_set_id, 'ign', f.ignored_at is not null, 'pageHeight', (sr.result->>'pageHeight')::numeric, 'detectedClef', sr.result->>'detectedClef', 'ocrText', sr.result->>'ocrText', 'lines', sr.result->'lines', 'rawLines', sr.result->'rawLines', 'marginLines', sr.result->'marginLines')::text from files f join note_sets n on n.id = f.note_set_id join ingest_batch_documents d on d.id = f.batch_document_id join ingest_batches b on b.id = d.batch_id left join lateral (select result from stage_runs where file_id = f.id and stage = 'extract' and status = 'done' order by created_at desc limit 1) sr on true where b.channel <> 'moved' order by b.created_at, d.sort_start, f.sort_order`

interface Row {
  id: string
  batch: string
  org: string
  hint: string | null
  doc: string
  docName: string
  set: string
  ign: boolean
  pageHeight: number | null
  detectedClef: Clef | null
  ocrText: string | null
  lines: OcrLine[] | null
  rawLines: OcrLine[] | null
  marginLines: MarginLine[] | null
}

interface SavedBatch {
  batchIds: string[]
  titleHint: string | null
  documents: Array<{ id: string; name: string; earlier: boolean }>
  evidence: DocumentEvidence[]
  setOf: Array<[string, string]>
}

const [csvPath, outDir] = process.argv.slice(2)
if (csvPath === "sql") {
  console.log(SQL)
  process.exit(0)
}
if (!csvPath || !outDir) {
  console.error("usage: save-batches.mts sql | <batch-pages.csv> <dir> [--earlier <dir2>]   (see the header)")
  process.exit(1)
}
const earlierAt = process.argv.indexOf("--earlier")
const earlierDir = earlierAt < 0 ? null : process.argv[earlierAt + 1]
const grouperAt = process.argv.indexOf("--grouper")
const leftBy: typeof groupPages =
  grouperAt < 0
    ? groupPages
    : ((await import(pathToFileURL(resolve(process.argv[grouperAt + 1])).href)) as { groupPages: typeof groupPages }).groupPages

// One column of JSON text per line, quoted the CSV way.
const rows = readFileSync(csvPath, "utf8")
  .split("\n")
  .slice(1)
  .filter((line) => line.length > 0)
  .map((line) => JSON.parse(line.startsWith('"') ? line.slice(1, -1).replace(/""/g, '"') : line) as Row)

const parsed = await executeParseStage({
  files: rows.map((r) => ({
    fileId: r.id,
    ocrText: r.ocrText ?? "",
    lines: r.lines ?? [],
    rawLines: r.rawLines ?? undefined,
    pageHeight: Number(r.pageHeight ?? 0),
    detectedClef: r.detectedClef ?? undefined,
  })),
})
const parseOf = new Map(parsed.results.map((p) => [p.fileId, p.parseResult]))

const batches = new Map<string, Row[]>()
for (const row of rows) batches.set(row.batch, [...(batches.get(row.batch) ?? []), row])

function documentsOf(batchRows: Row[], earlier: boolean): { documents: SavedBatch["documents"]; evidence: DocumentEvidence[] } {
  const docs = new Map<string, Row[]>()
  for (const row of batchRows) docs.set(row.doc, [...(docs.get(row.doc) ?? []), row])
  const documents = [...docs].map(([id, docRows]) => ({ id, name: docRows[0].docName, earlier }))
  const evidence = [...docs].map(([id, docRows]): DocumentEvidence => ({
    id,
    earlier,
    pages: docRows.map((r) => {
      const p = parseOf.get(r.id)
      const height = Number(r.pageHeight ?? 0)
      // A page with no stored OCR reads nothing, as in production.
      const read = r.ocrText !== null
      return {
        id: r.id,
        title: read ? (p?.title ?? "") : "",
        pageType: read ? (p?.pageType ?? null) : null,
        arrangers: read ? (p?.credits.arrangers ?? []) : [],
        credited: read && p ? hasAnyCredit(p.credits) : false,
        fingerprints: [...footerFingerprints(r.rawLines ?? [], height), ...marginFingerprints(r.marginLines ?? [])],
        runningTitles: runningTitles(r.rawLines ?? [], height),
      }
    }),
  }))
  return { documents, evidence }
}

mkdirSync(outDir, { recursive: true })
if (earlierDir) mkdirSync(earlierDir, { recursive: true })
// What each org's earlier batches leave unsorted, as the batches go by.
const waiting = new Map<string, { documents: SavedBatch["documents"]; evidence: DocumentEvidence[] }>()
for (const [batchId, batchRows] of batches) {
  const { documents, evidence } = documentsOf(batchRows, false)
  const setOf = batchRows.map((r): [string, string] => [r.id, r.set])
  const saved: SavedBatch = { batchIds: [batchId], titleHint: batchRows[0].hint, documents, evidence, setOf }
  writeFileSync(`${outDir}/${batchId}.json`, JSON.stringify(saved))
  if (!earlierDir) continue

  const org = batchRows[0].org
  const before = waiting.get(org) ?? { documents: [], evidence: [] }
  const rowById = new Map(rows.map((r) => [r.id, r]))
  const earlierSetOf = before.evidence.flatMap((d) => d.pages.map((p): [string, string] => [p.id, rowById.get(p.id)?.set ?? "?"]))
  const chained: SavedBatch = {
    batchIds: [batchId],
    titleHint: saved.titleHint,
    documents: [...before.documents, ...documents],
    evidence: [...before.evidence, ...evidence],
    setOf: [...earlierSetOf, ...setOf],
  }
  writeFileSync(`${earlierDir}/${batchId}.json`, JSON.stringify(chained))
  // This batch's own unsorted pages wait for the next one. Ignored pages do
  // not: a later batch never sorts them.
  const ignored = new Set(batchRows.filter((r) => r.ign).map((r) => r.id))
  const unsorted = new Set(
    leftBy(evidence, { titleHint: saved.titleHint })
      .filter((g) => g.unsure)
      .flatMap((g) => g.pageIds)
      .filter((id) => !ignored.has(id)),
  )
  const left = evidence
    .map((doc) => ({ ...doc, earlier: true, pages: doc.pages.filter((p) => unsorted.has(p.id)) }))
    .filter((doc) => doc.pages.length > 0)
  waiting.set(org, {
    documents: [...before.documents, ...left.map((doc) => ({ id: doc.id, name: documents.find((d) => d.id === doc.id)?.name ?? doc.id, earlier: true }))],
    evidence: [...before.evidence, ...left],
  })
}
console.log(`${batches.size} batches, ${rows.length} pages saved to ${outDir}${earlierDir ? ` (with earlier pages: ${earlierDir})` : ""}`)
