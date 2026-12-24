/**
 * Which stored sets hold two editions of one song (a flex edition beside an
 * ordinary one)? Runs the analysis's own rule (`detectEditions`, packages/core/
 * src/pipeline/editions.ts) over an export of every page, so a change to the
 * rule shows at once how many sets it would split. Offline: reads only the CSV.
 *
 *   # export once: SKILL.md, *Census of every page* (<dir>/pages.csv)
 *   pnpm --filter @notegruva/parser build
 *   npx tsx .claude/skills/diagnose/edition-census.mts <dir>/pages.csv [--set <id>] [--flex-is-out]
 *
 * One line per set the rule matches, then the totals. `--set` also prints which
 * pages go to each edition. `--flex-is-out` asks what a set's next analysis
 * asks once the flex edition has moved to a set of its own.
 */
import { readFileSync } from "node:fs"

delete process.env.ANTHROPIC_API_KEY // the heuristic path: no page text leaves this machine
const { executeAnalyzeStage } = await import("../../../packages/core/src/pipeline/stages/analyze-stage.js")
const { detectEditions } = await import("../../../packages/core/src/pipeline/editions.js")

interface OcrLine { text: string; height: number; centerY: number; centerX?: number }
interface Page {
  id: string; set: string; title: string | null; ign?: unknown; dupOf?: string | null
  pageHeight: number | null; ocrText: string | null; lines: OcrLine[] | null; rawLines: OcrLine[] | null
}

const [csv, ...args] = process.argv.slice(2)
if (!csv || csv.startsWith("--")) {
  console.error("usage: edition-census.mts <pages.csv> [--set <id>] [--flex-is-out]")
  process.exit(2)
}
const only = args.includes("--set") ? args[args.indexOf("--set") + 1] : undefined
const flexIsOut = args.includes("--flex-is-out")
/** One set never has this many pages: a holder of unsorted ones does. */
const MAX_PAGES = 400

const sets = new Map<string, Page[]>()
for (const line of readFileSync(csv, "utf8").split("\n").slice(1)) {
  if (!line.trim()) continue
  const page = JSON.parse(line.startsWith('"') ? line.slice(1, -1).replace(/""/g, '"') : line) as Page
  if (page.ign || (only && page.set !== only)) continue
  sets.set(page.set, [...(sets.get(page.set) ?? []), page])
}

let tested = 0
let hits = 0
for (const [id, stored] of sets) {
  if (stored.length > MAX_PAGES) continue
  tested++
  let shown = stored.filter((p) => !p.dupOf)
  const { pages } = await executeAnalyzeStage({
    files: stored.map((p) => ({
      fileId: p.id, ocrText: p.ocrText ?? "", lines: p.lines ?? [], rawLines: p.rawLines ?? undefined,
      pageHeight: p.pageHeight ?? 0, isDuplicate: Boolean(p.dupOf),
    })),
  })
  const read = new Map(pages.map((p) => [p.fileId, p]))
  const input = () => shown.map((p) => {
    const r = read.get(p.id)
    return {
      fileId: p.id,
      pageType: r?.pageType ?? null,
      voice: r?.instrument ? { instrument: r.instrument.split("+")[0], number: r.voice } : null,
      ...(r?.pageIndex !== undefined ? { pageIndex: r.pageIndex } : {}),
      lines: (p.rawLines ?? []).map((l) => ({ text: l.text, y: l.centerY / (p.pageHeight || 1) })),
    }
  })
  let editions = detectEditions(input())
  if (flexIsOut) {
    const out = new Set(editions?.flex)
    shown = shown.filter((p) => !out.has(p.id))
    editions = detectEditions(input(), { flexIsOut: true })
  }
  if (!editions) continue
  hits++
  console.log(`${id} "${stored[0].title ?? ""}": flex ${editions.flex.length}, ordinary ${editions.ordinary.length}, third ${editions.third.length}`)
  if (!only) continue
  const label = (fileId: string) => {
    const r = read.get(fileId)
    return r?.instrument ? `${r.instrument} ${r.voice}` : (r?.pageType ?? "no voice")
  }
  for (const [name, ids] of Object.entries(editions)) console.log(`  ${name}: ${ids.map(label).join(", ")}`)
}
console.log(`${hits} of ${tested} sets match`)
