/**
 * Layout features that tell a full-score page from an instrument list and a
 * part page, for every stored page (or the pages of the given sets). Read-only.
 *
 *   npx tsx .claude/skills/diagnose/score-features.mts [--sets id,id] > features.tsv
 *
 * Columns: set title, sort order, stored category, stored voice, staff count
 * (clean), names read on all lines, names read on the header lines, labels in
 * the left margin, the median gap between them in line heights, copy-count
 * lines, an "Instrumentation" heading, a score word at the top.
 */
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runPsql } from "./psql-env.mjs"
import { matchInstruments } from "../../../packages/parser/src/index.js"
import { executeParseStage } from "../../../packages/core/src/pipeline/stages/parse-stage.js"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const line = readFileSync(join(repoRoot, "apps/web/.env.local"), "utf8")
    .split("\n")
    .find((l) => l.startsWith("DATABASE_URL="))
  if (!line) throw new Error("DATABASE_URL not found")
  return line.slice("DATABASE_URL=".length).replace(/^"|"$/g, "").trim()
}

interface Line { text: string; centerY?: number; centerX?: number; height?: number }
interface Row {
  id: string
  set: string
  title: string
  sort: number
  cat: string | null
  inst: string | null
  ssc: number | null
  dup: boolean
  rawLines: Line[] | null
  lines: Line[] | null
  ocrText: string
  pageHeight: number
}

const setsArg = process.argv.indexOf("--sets")
const sets = setsArg > 0 ? process.argv[setsArg + 1].split(",") : null
const where = sets ? `and f.note_set_id in (${sets.map((s) => `'${s.replace(/[^\w-]/g, "")}'`).join(",")})` : ""

const json = runPsql(databaseUrl(), `
  select json_agg(json_build_object(
    'id', f.id, 'set', f.note_set_id, 'title', coalesce(n.title, ''), 'sort', f.sort_order,
    'cat', f.page_category, 'inst', f.assigned_instrument->>'name',
    'ssc', (f.clean_analysis->>'staffSystemCount')::int, 'dup', f.duplicate_of_id is not null,
    'rawLines', sr.result->'rawLines', 'lines', sr.result->'lines', 'ocrText', coalesce(sr.result->>'ocrText', ''),
    'pageHeight', coalesce((sr.result->'pageHeight')::text::numeric, 0)))
  from files f join note_sets n on n.id = f.note_set_id
  join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
  where f.ignored_at is null and coalesce(f.clean_analysis->>'isBlank', 'false') <> 'true' ${where}`)
const rows = JSON.parse(json) as Row[]

const median = (xs: number[]): number => {
  if (xs.length === 0) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

export interface ScoreFeatures {
  rawNames: number
  hdrNames: number
  leftLabels: number
  gap: number
  copyCount: number
  instrWord: boolean
  scoreTop: boolean
}

function features(r: Row): ScoreFeatures {
  const raw = (r.rawLines ?? []).filter((l) => l.text?.trim())
  const hdr = (r.lines ?? []).filter((l) => l.text?.trim())
  const rawM = matchInstruments(raw.map((l) => l.text), raw.map((l) => l.centerY ?? 0), {
    centerX: raw.map((l) => l.centerX),
    centerY: raw.map((l) => l.centerY),
    heights: raw.map((l) => l.height),
  })
  const hdrM = matchInstruments(hdr.map((l) => l.text))
  const width = Math.max(1, ...raw.map((l) => (l.centerX ?? 0) + 0.2 * (l.height ?? 0) * l.text.length))
  const left = [...rawM.matchedIndices]
    .map((i) => raw[i])
    .filter((l) => l.centerX !== undefined && l.centerX - 0.2 * (l.height ?? 0) * l.text.length < 0.22 * width)
    .sort((a, b) => (a.centerY ?? 0) - (b.centerY ?? 0))
  const gaps: number[] = []
  for (let i = 1; i < left.length; i++) {
    const h = median([left[i].height ?? 0, left[i - 1].height ?? 0])
    if (h > 0) gaps.push(((left[i].centerY ?? 0) - (left[i - 1].centerY ?? 0)) / h)
  }
  const h = r.pageHeight || Math.max(...raw.map((l) => l.centerY ?? 0))
  return {
    rawNames: rawM.distinctNames,
    hdrNames: hdrM.distinctNames,
    leftLabels: left.length,
    gap: Math.round(median(gaps) * 10) / 10,
    copyCount: raw.filter((l) => /^\d{1,2}\s*[-–.]\s*[A-Za-zÆØÅæøå]/.test(l.text.trim()) || /\.{5,}\s*\d/.test(l.text)).length,
    instrWord: raw.some((l) => /instrumentation|besetning|instrumentering|bezetting/i.test(l.text)),
    scoreTop: raw.some(
      (l) => (l.centerY ?? h) < 0.12 * h && /^(full |conductor'?s? |condensed )?(score|partitur)$/i.test(l.text.trim()),
    ),
  }
}

const parsed = await executeParseStage({
  files: rows.map((r) => ({
    fileId: r.id,
    ocrText: r.ocrText,
    lines: (r.lines ?? []) as never,
    rawLines: (r.rawLines ?? undefined) as never,
    pageHeight: r.pageHeight,
  })),
})
const nowById = new Map(parsed.results.map((p) => [p.fileId, p.parseResult.pageType]))

console.log(["set", "title", "sort", "cat", "now", "inst", "dup", "ssc", "rawNames", "hdrNames", "left", "gap", "copy", "instrWord", "scoreTop", "id"].join("\t"))
for (const r of rows.sort((a, b) => a.set.localeCompare(b.set) || a.sort - b.sort)) {
  const f = features(r)
  console.log([r.set, r.title.slice(0, 18), r.sort, r.cat ?? "-", nowById.get(r.id) ?? "-", r.inst ?? "-", r.dup ? "dup" : "", r.ssc ?? "", f.rawNames, f.hdrNames, f.leftLabels, f.gap, f.copyCount, f.instrWord ? "I" : "", f.scoreTop ? "S" : "", r.id].join("\t"))
}
