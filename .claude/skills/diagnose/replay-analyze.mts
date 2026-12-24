/**
 * Replay the analyze heuristic on a real note set's persisted OCR data —
 * offline, read-only, no LLM call. Proves classification/parser changes
 * against production data without re-running the pipeline or touching the DB.
 *
 * Usage (from the repo root; packages must be built with `pnpm -r build`):
 *   npx tsx .claude/skills/diagnose/replay-analyze.mts <noteSetId> [--titles]
 *
 * `--titles` also prints the title the parser read on each page (the input
 * to the title vote when no cover/overview page names the set).
 *
 * `--split` also runs the piece-cluster stage on the analyzed pages (does the
 * set look like more than one piece?) and prints the pieces it would suggest
 * with each boundary's evidence, or the fact that it found one piece.
 *
 * `--parsed <regex>` prints every instrument the parser read on each page
 * whose entries match (key, voice, flex part), before analysis picks one.
 *
 * `--drop <regex>` removes every OCR line that matches before the replay.
 * Use it to test a suspected cause: "would this page be right if the title
 * line were not read as an instrument?".
 *
 * `--only <regex>` replays just the pages whose OCR text matches, as if they
 * were a set of their own, and `--not <regex>` leaves the matching pages out
 * (both can be given). Use it on a set that holds several editions of one
 * piece: which errors go away when it is split? The last lines of the page
 * list say whether the pages read as a flex set.
 *
 * Needs DATABASE_URL — read from apps/web/.env.local (run `pnpm env:pull
 * --dev` first in a fresh worktree) or from the environment.
 */
import { runPsql } from "./psql-env.mjs"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { executeAnalyzeStage } from "../../../packages/core/src/pipeline/stages/analyze-stage.js"
import { executeParseStage } from "../../../packages/core/src/pipeline/stages/parse-stage.js"
import type { AnalyzeFileInput } from "../../../packages/core/src/pipeline/stages/analyze-stage.js"
import { executePieceClusterStage } from "../../../packages/core/src/pipeline/stages/piece-cluster-stage.js"
import * as parser from "../../../packages/parser/src/index.js"

// `voiceSlot` (apps/web/src/lib/voice-slot.ts) puts the clef into the slot of
// an instrument with one fixed clef. Read through the namespace so this
// script still runs against an older parser without `hasVariableClef`
// (replay-sweep.sh's HEAD pass), where slots were name|key|voice.
const parserExports: { hasVariableClef?: (name: string) => boolean } = parser
const hasVariableClef = parserExports.hasVariableClef

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")

function resolveDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const envFile = readFileSync(join(repoRoot, "apps/web/.env.local"), "utf8")
  const line = envFile.split("\n").find((l) => l.startsWith("DATABASE_URL="))
  if (!line) throw new Error("DATABASE_URL not found in apps/web/.env.local")
  return line.slice("DATABASE_URL=".length).replace(/^"|"$/g, "").trim()
}

interface Row {
  fileId: string
  name: string
  sortOrder: number
  ocrText: string
  lines: AnalyzeFileInput["lines"]
  rawLines: AnalyzeFileInput["rawLines"]
  pageHeight: number
  imageHash?: string | null
  detectedClef?: AnalyzeFileInput["detectedClef"] | null
  imageType?: AnalyzeFileInput["imageType"] | null
  turnedLines?: AnalyzeFileInput["turnedLines"] | null
  isDuplicate: boolean
}

async function main() {
  const noteSetId = process.argv[2]
  if (!noteSetId || !/^[\w-]+$/.test(noteSetId)) {
    console.error("usage: npx tsx replay-analyze.mts <noteSetId> [--titles] [--split]")
    process.exit(1)
  }
  // Heuristic-only replay: the LLM path only shapes title/credits metadata,
  // and skipping it keeps the replay free, fast, and deterministic.
  delete process.env.ANTHROPIC_API_KEY

  const query = `
    SELECT json_agg(json_build_object(
      'fileId', sr.file_id,
      'name', f.original_name,
      'sortOrder', f.sort_order,
      'ocrText', COALESCE(sr.result->>'ocrText',''),
      'lines', COALESCE(sr.result->'lines','[]'::jsonb),
      'rawLines', sr.result->'rawLines',
      'pageHeight', COALESCE((sr.result->'pageHeight')::text::numeric, 0),
      'imageHash', sr.result->>'imageHash',
      'detectedClef', sr.result->>'detectedClef',
      'imageType', f.clean_analysis->>'imageType',
      'turnedLines', sr.result->'turnedLines',
      'isDuplicate', (f.duplicate_of_id IS NOT NULL)
    ))
    FROM stage_runs sr JOIN files f ON f.id = sr.file_id
    WHERE sr.note_set_id = '${noteSetId}' AND sr.stage = 'extract'`
  const json = runPsql(resolveDatabaseUrl(), query, 64 * 1024 * 1024)
  if (!json || json === "" || json === "null") {
    console.error(`no extract stage_runs found for note set ${noteSetId}`)
    process.exit(1)
  }

  const rows = (JSON.parse(json) as Row[]).sort((a, b) => a.sortOrder - b.sortOrder)
  const dropAt = process.argv.indexOf("--drop")
  if (dropAt !== -1) {
    const pattern = process.argv[dropAt + 1]
    if (!pattern) throw new Error("--drop needs a regex")
    const drop = new RegExp(pattern, "i")
    for (const r of rows) {
      r.lines = r.lines.filter((l) => !drop.test(l.text))
      r.rawLines = r.rawLines?.filter((l) => !drop.test(l.text))
      r.ocrText = r.ocrText.split("\n").filter((t) => !drop.test(t)).join("\n")
    }
  }
  const pagePattern = (flag: string): RegExp | null => {
    const at = process.argv.indexOf(flag)
    if (at === -1) return null
    const pattern = process.argv[at + 1]
    if (!pattern) throw new Error(`${flag} needs a regex`)
    return new RegExp(pattern, "i")
  }
  const only = pagePattern("--only")
  const not = pagePattern("--not")
  if (only || not) {
    const kept = rows.filter((r) => {
      const text = (r.rawLines ?? r.lines).map((l) => l.text).join("\n")
      return (!only || only.test(text)) && !not?.test(text)
    })
    console.log(`${kept.length} of ${rows.length} pages kept`)
    rows.splice(0, rows.length, ...kept)
  }
  const nameById = new Map(rows.map((r) => [r.fileId, r.name]))

  const result = await executeAnalyzeStage({
    files: rows.map((r) => ({
      fileId: r.fileId,
      ocrText: r.ocrText,
      lines: r.lines,
      rawLines: r.rawLines ?? undefined,
      pageHeight: r.pageHeight,
      isDuplicate: r.isDuplicate,
      imageHash: r.imageHash ?? undefined,
      imageType: r.imageType ?? undefined,
      detectedClef: r.detectedClef ?? undefined,
      turnedLines: r.turnedLines ?? undefined,
    })),
  })

  console.log(`== title: ${result.title || "(none)"} ==`)
  console.log("\n== pages ==")
  const orderById = new Map(rows.map((r, i) => [r.fileId, i]))
  const pages = [...result.pages].sort(
    (a, b) => (orderById.get(a.fileId) ?? 0) - (orderById.get(b.fileId) ?? 0),
  )
  for (const p of pages) {
    const label = p.pageType === "instrument"
      ? `${p.instrument} v${p.voice}${p.key ? ` (${p.key})` : ""}${p.clef ? ` [${p.clef}]` : ""}${p.pageIndex ? ` p${p.pageIndex}` : ""}${p.part ? ` part ${p.part}` : ""}`
      : ""
    console.log(`${(nameById.get(p.fileId) ?? p.fileId).padEnd(55)} ${String(p.pageType).padEnd(11)} ${label}`)
  }

  if (only || not) console.log(`flex set: ${result.isFlex}`)

  if (process.argv.includes("--titles")) {
    const parsed = await executeParseStage({ files: rows.map((r) => ({ ...r, rawLines: r.rawLines ?? undefined })) })
    console.log("\n== parsed title per page ==")
    for (const [i, r] of parsed.results.entries()) {
      const row = rows[i]
      console.log(`${(row?.name ?? r.fileId).padEnd(55)} ${row?.isDuplicate ? "dup" : "   "} ${String(r.parseResult.pageType).padEnd(11)} ${JSON.stringify(r.parseResult.title)}`)
    }
  }

  // `--parsed <regex>`: every instrument entry the parser read per page (before
  // analysis picks one), with key, voice and flex part, for pages where one
  // matches. Shows cue names ("Flute" inside a trumpet part) that stop the
  // page-level "Part N in Bb" key from being applied (`attachPartKey`).
  const parsedAt = process.argv.indexOf("--parsed")
  if (parsedAt !== -1) {
    const match = new RegExp(process.argv[parsedAt + 1] ?? ".", "i")
    const parsed = await executeParseStage({ files: rows.map((r) => ({ ...r, rawLines: r.rawLines ?? undefined })) })
    console.log("\n== parsed instruments per page ==")
    for (const [i, r] of parsed.results.entries()) {
      const entries = r.parseResult.instruments.map((e) => `${e.name}${e.key ? `(${e.key})` : ""} v${e.voice}`)
      if (!entries.some((e) => match.test(e))) continue
      const row = rows[i]
      console.log(`${(row?.name ?? r.fileId).padEnd(55)} ${row?.isDuplicate ? "dup" : "   "} part ${r.parseResult.flexPart ?? "-"}  ${entries.join(", ")}`)
    }
  }

  console.log("\n== overview instruments (expected) ==")
  for (const i of result.overviewInstruments) {
    console.log(
      `${i.name} v${i.voice}${i.key ? ` (${i.key})` : ""}${i.clef ? ` [${i.clef}]` : ""}  raw: ${JSON.stringify(i.raw)}`,
    )
  }

  if (process.argv.includes("--split")) {
    // The same inputs run-analyze.ts builds for detectPieceSplit, minus key
    // consensus (a page-2 header missing its key can split a slot in two).
    const rowById = new Map(rows.map((r) => [r.fileId, r]))
    const split = executePieceClusterStage({
      pages: pages.map((p) => {
        const row = rowById.get(p.fileId)
        return {
          fileId: p.fileId,
          sortOrder: row?.sortOrder ?? 0,
          title: p.title,
          pageType: p.pageType,
          arrangers: p.arrangers,
          // Same slot as `voiceSlot` (apps/web/src/lib/voice-slot.ts).
          slot:
            p.pageType === "instrument" && p.instrument
              ? `${p.instrument}|${p.key}|${p.voice}${!hasVariableClef || hasVariableClef(p.instrument) ? "" : `|${p.clef ?? ""}`}`
              : null,
          group: p.group,
          ...(p.pageIndex !== undefined ? { pageIndex: p.pageIndex } : {}),
          ocrText: row?.ocrText ?? "",
          ...(row?.imageHash ? { imageHash: row.imageHash } : {}),
        }
      }),
    })
    console.log("\n== split suggestion ==")
    if (split.pieces.length === 0) {
      console.log("one piece (no suggestion)")
    } else {
      for (const [i, piece] of split.pieces.entries()) {
        console.log(`piece ${i + 1}: ${JSON.stringify(piece.titleGuess)} (${piece.fileIds.length} pages, confidence ${piece.confidence.toFixed(2)})`)
        for (const id of piece.fileIds) console.log(`    ${nameById.get(id) ?? id}`)
      }
      for (const b of split.boundaries) {
        console.log(`boundary after ${nameById.get(b.afterFileId) ?? b.afterFileId}: ${JSON.stringify(b.evidence)}`)
      }
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
