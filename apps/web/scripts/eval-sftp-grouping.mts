// Replay real note sets as fake ingest batches and report how often
// `groupPages` reproduces them. Read-only.
//
// Each finished note set is cut into "files" of PAGES_PER_FILE pages in page
// order (a printer job), the sets are concatenated in random order into one
// batch, and the grouping is compared to the truth:
//   exact:  the set came back as exactly one group holding all its files
//   split:  its files ended up in more than one group
//   merged: its group also holds files of another set
//
// Run: cd apps/web && npx tsx --env-file=.env.local scripts/eval-sftp-grouping.mts [sets=40] [pagesPerFile=4] [batchSize=5]

import { groupPages, runningTitles, type DocumentEvidence } from "@notegruva/core/pipeline"
import type { OcrLine } from "@notegruva/core/pipeline"
import { executeParseStage } from "@notegruva/core/pipeline/stages/parse-stage"

const SETS = Number(process.argv[2]) || 40
const PAGES_PER_FILE = Number(process.argv[3]) || 4
const BATCH_SIZE = Number(process.argv[4]) || 5

const { db } = await import("../src/db/index.js")
const { files, noteSets, stageRuns } = await import("../src/db/schema.js")
const { and, asc, desc, eq, inArray, isNull, sql } = await import("drizzle-orm")

const sets = await db
  .select({ id: noteSets.id, title: noteSets.title })
  .from(noteSets)
  .where(eq(noteSets.pipelineStatus, "done"))
  .orderBy(desc(noteSets.updatedAt))
  .limit(SETS)

interface SetPages {
  id: string
  title: string | null
  documents: DocumentEvidence[]
}

const replayed: SetPages[] = []
for (const set of sets) {
  const rows = await db
    .select({ id: files.id })
    .from(files)
    .where(and(eq(files.noteSetId, set.id), eq(files.status, "done"), isNull(files.ignoredAt)))
    .orderBy(asc(files.sortOrder), asc(files.createdAt))
  if (rows.length === 0) continue
  const runs = await db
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
      const r = run.result as { ocrText?: string; lines?: OcrLine[]; rawLines?: OcrLine[]; pageHeight?: number } | null
      return run.fileId && r
        ? [{ fileId: run.fileId, ocrText: r.ocrText ?? "", lines: r.lines ?? [], rawLines: r.rawLines, pageHeight: r.pageHeight ?? 0 }]
        : []
    }),
  })
  const byFile = new Map(parsed.results.map((p) => [p.fileId, p.parseResult]))
  const running = new Map(
    runs.map((run) => {
      const r = run.result as { rawLines?: OcrLine[]; pageHeight?: number } | null
      return [run.fileId, runningTitles(r?.rawLines ?? [], r?.pageHeight ?? 0)]
    }),
  )
  const documents: DocumentEvidence[] = []
  for (let i = 0; i < rows.length; i += PAGES_PER_FILE) {
    documents.push({
      id: `${set.id}#${i / PAGES_PER_FILE}`,
      pages: rows.slice(i, i + PAGES_PER_FILE).map((row) => {
        const p = byFile.get(row.id)
        return {
          id: `${set.id}#${row.id}`,
          title: p?.title ?? "",
          pageType: p?.pageType ?? null,
          arrangers: p?.credits.arrangers ?? [],
          runningTitles: running.get(row.id) ?? [],
        }
      }),
    })
  }
  replayed.push({ id: set.id, title: set.title, documents })
}

// Deterministic shuffle so runs are comparable.
let seed = 42
const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
const order = [...replayed].sort(() => random() - 0.5)

let exact = 0
let split = 0
let merged = 0
for (let b = 0; b < order.length; b += BATCH_SIZE) {
  const batch = order.slice(b, b + BATCH_SIZE)
  const groups = groupPages(batch.flatMap((s) => s.documents))
  const groupOf = new Map<string, number>()
  groups.forEach((g, i) => g.pageIds.forEach((id) => groupOf.set(id, i)))
  for (const set of batch) {
    const ids = set.documents.flatMap((d) => d.pages.map((p) => p.id))
    const used = new Set(ids.map((id) => groupOf.get(id)))
    const isSplit = used.size > 1
    const isMerged = [...used].some((g) =>
      groups[g ?? -1]?.pageIds.some((id) => !id.startsWith(`${set.id}#`)),
    )
    if (isSplit) split++
    if (isMerged) merged++
    if (!isSplit && !isMerged) exact++
    if (isSplit || isMerged) {
      console.log(
        `${isSplit ? "SPLIT " : ""}${isMerged ? "MERGED " : ""}${set.title ?? set.id}:`,
        set.documents.map((d) => d.pages.map((p) => groupOf.get(p.id)).join("")).join(" | "),
        "\n   groups:",
        [...used].map((g) => `${g}=${JSON.stringify(groups[g ?? -1]?.title)}`).join(", "),
      )
    }
  }
}

console.log(
  `\n${replayed.length} sets, ${PAGES_PER_FILE} pages/file, ${BATCH_SIZE} sets/batch: ` +
    `${exact} exact, ${split} split, ${merged} merged`,
)
process.exit(0)
