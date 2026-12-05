/**
 * Compare title and credit sources across real note sets, read-only:
 * what analysis stored (LLM or heuristic), the part-page header vote, and
 * what the heuristic path (no LLM) computes now. Use it before changing how
 * titles or credits are picked, to see the change on every set at once.
 *
 * Usage (from the repo root; packages must be built with `pnpm -r build`):
 *   npx tsx .claude/skills/diagnose/eval-titles.mts            # every set with pipeline_status = 'done'
 *   npx tsx .claude/skills/diagnose/eval-titles.mts <id> ...   # only these sets
 *   ... --llm   # also run the real LLM call (Haiku, one call per set; key from .env.local)
 *
 * Needs DATABASE_URL, read from apps/web/.env.local (`pnpm env:pull --dev`).
 */
import { runPsql } from "./psql-env.mjs"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { executeAnalyzeStage } from "../../../packages/core/src/pipeline/stages/analyze-stage.js"
import { executeParseStage } from "../../../packages/core/src/pipeline/stages/parse-stage.js"
import { voteTitleFromPages } from "../../../packages/core/src/pipeline/stages/merge-stage.js"
import type { AnalyzeFileInput } from "../../../packages/core/src/pipeline/stages/analyze-stage.js"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")

function envValue(name: string): string {
  if (process.env[name]) return process.env[name] ?? ""
  const line = readFileSync(join(repoRoot, "apps/web/.env.local"), "utf8")
    .split("\n").find((l) => l.startsWith(`${name}=`))
  if (!line) throw new Error(`${name} not found in apps/web/.env.local`)
  return line.slice(name.length + 1).replace(/^"|"$/g, "").trim()
}

function databaseUrl(): string {
  return envValue("DATABASE_URL")
}

function psql(query: string): string {
  return runPsql(databaseUrl(), query, 64 * 1024 * 1024)
}

interface Row {
  fileId: string
  sortOrder: number
  ocrText: string
  lines: AnalyzeFileInput["lines"]
  rawLines: AnalyzeFileInput["rawLines"] | null
  pageHeight: number
  isDuplicate: boolean
}

interface Stored {
  id: string
  title: string | null
  analyzed: { title?: string; source?: string; credits?: unknown } | null
}

async function main() {
  const withLlm = process.argv.includes("--llm")
  const ids = process.argv.slice(2).filter((a) => a !== "--llm")
  // Heuristic path unless --llm: what we get without the LLM.
  const llmKey = withLlm ? envValue("ANTHROPIC_API_KEY") : ""
  if (ids.some((id) => !/^[\w-]+$/.test(id))) throw new Error("bad note set id")
  const where = ids.length > 0
    ? `ns.id in (${ids.map((id) => `'${id}'`).join(",")})`
    : "ns.pipeline_status = 'done'"
  const stored = JSON.parse(psql(`
    select coalesce(json_agg(json_build_object('id', ns.id, 'title', ns.title, 'analyzed', sr.result) order by ns.created_at desc), '[]')
    from note_sets ns
    left join stage_runs sr on sr.note_set_id = ns.id and sr.stage = 'analyze' and sr.file_id is null
    where ${where}`)) as Stored[]

  for (const set of stored) {
    const json = psql(`
      select json_agg(json_build_object(
        'fileId', sr.file_id, 'sortOrder', f.sort_order,
        'ocrText', coalesce(sr.result->>'ocrText', ''),
        'lines', coalesce(sr.result->'lines', '[]'::jsonb),
        'rawLines', sr.result->'rawLines',
        'pageHeight', coalesce((sr.result->'pageHeight')::text::numeric, 0),
        'isDuplicate', (f.duplicate_of_id is not null)))
      from stage_runs sr join files f on f.id = sr.file_id
      where sr.note_set_id = '${set.id}' and sr.stage = 'extract'`)
    if (!json || json === "null") {
      console.log(`\n### ${set.id}: no extract runs`)
      continue
    }
    const rows = (JSON.parse(json) as Row[]).sort((a, b) => a.sortOrder - b.sortOrder)
    const files = rows.map((r) => ({ ...r, rawLines: r.rawLines ?? undefined }))

    const parsed = await executeParseStage({ files })
    const pageTitles = parsed.results.map((r) => r.parseResult)
    const counts = new Map<string, number>()
    for (const p of pageTitles) counts.set(p.title, (counts.get(p.title) ?? 0) + 1)
    delete process.env.ANTHROPIC_API_KEY
    const heuristic = await executeAnalyzeStage({ files })
    if (llmKey) process.env.ANTHROPIC_API_KEY = llmKey
    const live = llmKey ? await executeAnalyzeStage({ files }) : null

    console.log(`\n### ${set.id}  (${rows.length} pages)`)
    console.log(`stored title:    ${JSON.stringify(set.title)}`)
    console.log(`analyzed (${set.analyzed?.source ?? "-"}): ${JSON.stringify(set.analyzed?.title ?? null)}  credits ${JSON.stringify(set.analyzed?.credits ?? null)}`)
    console.log(`header vote:     ${JSON.stringify(voteTitleFromPages(pageTitles.map((p) => p.title)))}`)
    console.log(`heuristic now:   ${JSON.stringify(heuristic.title)} (${heuristic.titleSource})  credits ${JSON.stringify(heuristic.credits)}`)
    if (live) console.log(`with LLM now:    ${JSON.stringify(live.title)} (${live.titleSource})  credits ${JSON.stringify(live.credits)}${live.llmError ? `  llmError ${live.llmError}` : ""}`)
    console.log(`cover/overview:  ${JSON.stringify(pageTitles.filter((p) => p.pageType === "cover" || p.pageType === "overview").map((p) => `${p.pageType}: ${p.title}`))}`)
    console.log(`page titles:     ${JSON.stringify([...counts].sort((a, b) => b[1] - a[1]).slice(0, 6))}`)
  }
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
