// Rebuild the header text of stored pages after a change to what counts as
// music (`detectMusicRegions` in core's extract stage). Each page's extract
// result keeps everything OCR read (`rawLines`); its `lines` / `ocrText`, which
// titles, labels and batch grouping read, are those raw lines minus the music.
// This recomputes the music regions from the cleaned page and the header lines
// with the extract stage's own `headerLines`, so no OCR runs and the raw
// reading stays as it is. Written for the staff-line fix of 2026-11-17: before
// it, a title block counted as music and 308 prod pages kept their title only
// in `rawLines`.
//
//   cd apps/web
//   pnpm --filter @notegruva/core build                     # the script reads core's dist/
//   npx tsx --env-file=.env.local scripts/backfill-header-lines.mts --all                  # dry run
//   npx tsx --env-file=.env.local scripts/backfill-header-lines.mts <noteSetId> [...]      # dry run, some sets
//   npx tsx --env-file=.env.local scripts/backfill-header-lines.mts --all --write          # does it
//
// Skips what the extract stage itself runs without music regions (cover pages,
// photo-masked pages) and blank pages. The dry run prints, per note set, the
// pages whose text changes and how many of them get a header back that was
// empty, and writes every change (old and new first lines) to a JSON file.
// `--write` first saves the old `lines` / `ocrText` of every row it changes to
// a JSON file (both paths are printed), then updates only those two fields.
//
// Nothing is re-analyzed here. A set's analysis and a batch's grouping read
// the new text only when they run again: `resort-batch.mts` for printer
// batches, "Kjør på nytt → Analyse" for a set.

import { writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { detectMusicRegions, headerLines, type OcrLine } from "@notegruva/core/pipeline/stages/extract-stage"
import { getStorage } from "../src/lib/storage/index.js"

const args = process.argv.slice(2)
const write = args.includes("--write")
const all = args.includes("--all")
const setIds = args.filter((arg) => !arg.startsWith("--"))
if (!all && setIds.length === 0) {
  console.error("usage: backfill-header-lines.mts --all|<noteSetId> [...] [--write]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, noteSets, stageRuns } = await import("../src/db/schema.js")
const { and, eq, inArray, isNotNull, sql } = await import("drizzle-orm")

interface StoredExtract {
  lines?: OcrLine[]
  ocrText?: string
  rawLines?: OcrLine[]
  pageHeight?: number
  photoRegionsMasked?: number
}

const rows = await db
  .select({
    runId: stageRuns.id,
    result: stageRuns.result,
    fileId: files.id,
    noteSetId: files.noteSetId,
    title: noteSets.title,
    cleanedBlobUrl: files.cleanedBlobUrl,
    imageType: sql<string | null>`${files.cleanAnalysis}->>'imageType'`,
    isBlank: sql<string | null>`${files.cleanAnalysis}->>'isBlank'`,
  })
  .from(stageRuns)
  .innerJoin(files, eq(files.id, stageRuns.fileId))
  .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
  .where(
    and(
      eq(stageRuns.stage, "extract"),
      eq(stageRuns.status, "done"),
      isNotNull(files.cleanedBlobUrl),
      all ? undefined : inArray(files.noteSetId, setIds),
    ),
  )

interface Change {
  runId: string
  fileId: string
  noteSetId: string
  restored: boolean
  old: { lines: OcrLine[]; ocrText: string }
  next: { lines: OcrLine[]; ocrText: string }
}

const changes: Change[] = []
const perSet = new Map<string, { title: string; checked: number; changed: number; restored: number }>()
let skipped = 0
let failed = 0

const todo = rows.filter((row) => {
  const r = row.result as StoredExtract | null
  const usable =
    r?.rawLines && (r.pageHeight ?? 0) > 0 && row.imageType !== "cover" && !r.photoRegionsMasked && row.isBlank !== "true"
  if (!usable) skipped++
  return usable
})
console.error(`${rows.length} extract results, ${todo.length} to check, ${skipped} skipped (cover, photo, blank or no raw lines)`)

async function check(row: (typeof todo)[number]): Promise<void> {
  const r = row.result as StoredExtract
  const stats = perSet.get(row.noteSetId) ?? { title: row.title, checked: 0, changed: 0, restored: 0 }
  perSet.set(row.noteSetId, stats)
  try {
    // The bucket is private: read with the app's key, never a plain fetch.
    const page = await getStorage("remote").readBlobUrl(row.cleanedBlobUrl!)
    const regions = await detectMusicRegions(page)
    const lines = headerLines(r.rawLines!, r.pageHeight!, regions)
    const ocrText = lines.map((l) => l.text).join("\n")
    stats.checked++
    const oldText = r.ocrText ?? ""
    if (ocrText === oldText) return
    const restored = oldText.trim() === "" && ocrText.trim() !== ""
    stats.changed++
    if (restored) stats.restored++
    changes.push({
      runId: row.runId,
      fileId: row.fileId,
      noteSetId: row.noteSetId,
      restored,
      old: { lines: r.lines ?? [], ocrText: oldText },
      next: { lines, ocrText },
    })
  } catch (err) {
    failed++
    console.error(`  ${row.fileId}: ${err instanceof Error ? err.message : "Unknown error"}`)
  }
}

// A few downloads at a time: each cleaned page is about 3 MB.
const CONCURRENCY = 6
let next = 0
let done = 0
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < todo.length) {
      const row = todo[next++]
      await check(row)
      if (++done % 100 === 0) console.error(`  ${done}/${todo.length}`)
    }
  }),
)

const stamp = new Date().toISOString().replace(/[:.]/g, "-")
const firstLines = (text: string) => text.split("\n").slice(0, 6).join(" | ")
const reportPath = path.join(tmpdir(), `backfill-header-lines-${stamp}.json`)
writeFileSync(
  reportPath,
  JSON.stringify(
    changes.map((c) => ({ fileId: c.fileId, noteSetId: c.noteSetId, restored: c.restored, old: firstLines(c.old.ocrText), new: firstLines(c.next.ocrText) })),
    null,
    1,
  ),
)

console.log(`\n${"set".padEnd(23)} ${"title".padEnd(34)} checked changed restored`)
for (const [id, s] of [...perSet].sort((a, b) => b[1].changed - a[1].changed)) {
  if (s.changed === 0) continue
  console.log(`${id.padEnd(23)} ${s.title.slice(0, 34).padEnd(34)} ${String(s.checked).padStart(7)} ${String(s.changed).padStart(7)} ${String(s.restored).padStart(8)}`)
}
const restoredTotal = changes.filter((c) => c.restored).length
console.log(`\n${changes.length} pages change (${restoredTotal} get a header back), ${failed} failed. Every change: ${reportPath}`)

if (!write) {
  console.log("Dry run: nothing written. Add --write to update the extract results.")
  process.exit(0)
}

const backupPath = path.join(tmpdir(), `backfill-header-lines-backup-${stamp}.json`)
writeFileSync(backupPath, JSON.stringify(changes.map((c) => ({ runId: c.runId, lines: c.old.lines, ocrText: c.old.ocrText }))))
console.log(`Old values saved to ${backupPath}`)
for (const c of changes) {
  await db
    .update(stageRuns)
    .set({
      result: sql`${stageRuns.result} || ${JSON.stringify({ lines: c.next.lines, ocrText: c.next.ocrText })}::jsonb`,
    })
    .where(eq(stageRuns.id, c.runId))
}
console.log(`Updated ${changes.length} extract results.`)
process.exit(0)
