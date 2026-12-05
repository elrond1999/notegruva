/**
 * Replay the piece-cluster stage ("this set looks like N pieces") exactly as
 * prod ran it: the same inputs `detectPieceSplit` in apps/web/src/lib/run-analyze.ts
 * builds, read from stored state. Offline and read-only.
 *
 * Why not `replay-analyze.mts --split`: that one re-runs analyze and feeds the
 * fresh per-page answers, includes duplicates and ignored pages and has no
 * `createdAtMs` tiebreak, so it can say "one piece" where prod stored five
 * (seen 2026-10-30 on -E440b3FVT8IiKBfRmsfw). Use this one to explain a stored
 * `note_sets.split_suggestion`; use `--split` to test a parser change.
 *
 * Inputs, as prod: files with status done, not duplicate, not ignored; the
 * stored `page_category` and `assigned_instrument` (manual edits included);
 * title and arrangers from the last analyze stage_run; ocrText and imageHash
 * from extract.
 *
 * Usage (from the repo root; imports core source, no build needed):
 *   npx tsx .claude/skills/diagnose/replay-split.mts <noteSetId>
 *
 * Prints the pieces, each boundary's evidence, the voice slots shared across
 * each cut with their page numbers (the "collisions" input), and every page in
 * the order the stage reads them with the piece it landed in.
 *
 * Needs DATABASE_URL, from apps/web/.env.local or the environment.
 */
import { runPsql } from "./psql-env.mjs"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  executePieceClusterStage,
  type PieceClusterPageInput,
} from "../../../packages/core/src/pipeline/stages/piece-cluster-stage.js"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")

function resolveDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const envFile = readFileSync(join(repoRoot, "apps/web/.env.local"), "utf8")
  const line = envFile.split("\n").find((l) => l.startsWith("DATABASE_URL="))
  if (!line) throw new Error("DATABASE_URL not found in apps/web/.env.local")
  return line.slice("DATABASE_URL=".length).replace(/^"|"$/g, "").trim()
}

interface StoredInstrument {
  name?: string
  key?: string
  voice?: number
  group?: string
  pageIndex?: number
}

interface Row {
  fileId: string
  name: string
  sortOrder: number
  createdAtMs: number
  pageType: string | null
  inst: StoredInstrument | null
  title: string | null
  arrangers: string[]
  ocrText: string
  imageHash: string | null
}

const noteSetId = process.argv[2]
if (!noteSetId || !/^[\w-]+$/.test(noteSetId)) {
  console.error("usage: npx tsx replay-split.mts <noteSetId>")
  process.exit(1)
}

const query = `
  SELECT json_agg(json_build_object(
    'fileId', f.id, 'name', f.original_name, 'sortOrder', f.sort_order,
    'createdAtMs', (extract(epoch from f.created_at) * 1000)::bigint,
    'pageType', f.page_category, 'inst', f.assigned_instrument,
    'title', p->>'title', 'arrangers', coalesce(p->'arrangers', '[]'::jsonb),
    'ocrText', coalesce(e.result->>'ocrText', ''), 'imageHash', e.result->>'imageHash'))
  FROM files f
  LEFT JOIN stage_runs e ON e.file_id = f.id AND e.stage = 'extract'
  LEFT JOIN stage_runs a ON a.note_set_id = f.note_set_id AND a.stage = 'analyze' AND a.file_id IS NULL
  LEFT JOIN LATERAL (SELECT p FROM jsonb_array_elements(a.result->'pages') p WHERE p->>'fileId' = f.id) pp ON true
  WHERE f.note_set_id = '${noteSetId}' AND f.status = 'done'
    AND f.duplicate_of_id IS NULL AND f.ignored_at IS NULL`
const json = runPsql(resolveDatabaseUrl(), query, 128 * 1024 * 1024)
if (!json || json === "null") {
  console.error(`no done pages found for note set ${noteSetId}`)
  process.exit(1)
}
const rows = JSON.parse(json) as Row[]

function slotOf(inst: StoredInstrument | null): string | null {
  return inst?.name ? `${inst.name}|${inst.key ?? ""}|${inst.voice ?? 1}` : null
}

const pages: PieceClusterPageInput[] = rows.map((r) => ({
  fileId: r.fileId,
  sortOrder: r.sortOrder,
  createdAtMs: Number(r.createdAtMs),
  title: r.title ?? "",
  pageType: r.pageType as PieceClusterPageInput["pageType"],
  arrangers: r.arrangers,
  slot: slotOf(r.inst),
  ...(r.inst?.group ? { group: r.inst.group as NonNullable<PieceClusterPageInput["group"]> } : {}),
  ...(r.inst?.pageIndex !== undefined ? { pageIndex: r.inst.pageIndex } : {}),
  ocrText: r.ocrText,
  ...(r.imageHash ? { imageHash: r.imageHash } : {}),
}))

const { pieces, boundaries } = executePieceClusterStage({ pages })
const rowById = new Map(rows.map((r) => [r.fileId, r]))
const pageById = new Map(pages.map((p) => [p.fileId, p]))

console.log(`pages: ${rows.length}, pieces: ${pieces.length || "one (no suggestion)"}`)
for (const [i, p] of pieces.entries()) {
  console.log(`  P${i + 1} ${JSON.stringify(p.titleGuess)} ${p.fileIds.length} pages, confidence ${p.confidence}`)
}
for (const b of boundaries) {
  const r = rowById.get(b.afterFileId)
  console.log(`boundary after ${r?.name} (sort ${r?.sortOrder}): ${JSON.stringify(b.evidence)}`)
}

if (pieces.length > 1) {
  console.log("\n== voice slots shared across each cut (L/R page numbers, ? = not read) ==")
  const runs = pieces.map((p) => p.fileIds.flatMap((id) => pageById.get(id) ?? []))
  for (let i = 1; i < runs.length; i++) {
    const left = runs[i - 1]
    const right = runs[i]
    const leftSlots = new Map<string, PieceClusterPageInput[]>()
    for (const p of left) if (p.slot) leftSlots.set(p.slot, [...(leftSlots.get(p.slot) ?? []), p])
    const shared = [...new Set(right.flatMap((p) => (p.slot ? [p.slot] : [])))].filter((s) => leftSlots.has(s))
    const fmt = (ps: PieceClusterPageInput[]) => ps.map((p) => p.pageIndex ?? "?").join(",")
    console.log(
      `P${i}|P${i + 1}: ${shared.map((s) => `${s} L[${fmt(leftSlots.get(s) ?? [])}] R[${fmt(right.filter((p) => p.slot === s))}]`).join("; ") || "none"}`,
    )
  }
}

console.log("\n== pages in stage order (sort, created, piece, category, voice, title, file) ==")
const pieceOf = new Map<string, number>()
pieces.forEach((p, i) => p.fileIds.forEach((id) => pieceOf.set(id, i + 1)))
const sorted = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAtMs - b.createdAtMs)
for (const r of sorted) {
  const inst = r.inst?.name
    ? `${r.inst.name} v${r.inst.voice ?? ""}${r.inst.key ? ` ${r.inst.key}` : ""}${r.inst.pageIndex ? ` p${r.inst.pageIndex}` : ""}`
    : ""
  console.log(
    `${String(r.sortOrder).padStart(6)} ${new Date(Number(r.createdAtMs)).toISOString().slice(11, 19)} P${pieceOf.get(r.fileId) ?? "-"} ${(r.pageType ?? "-").padEnd(10)} ${inst.padEnd(28)} ${JSON.stringify(r.title ?? "").padEnd(34)} ${r.name}`,
  )
}
