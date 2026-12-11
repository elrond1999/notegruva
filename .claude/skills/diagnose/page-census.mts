/**
 * Try a rule about a whole PAGE on every stored page before anyone writes it:
 * which pages meet all of these conditions, and what does today's parser make
 * of them? (`line-census.mts` asks the same of one line.)
 *
 *   npx tsx .claude/skills/diagnose/page-census.mts <export.csv> '<condition>' ['<condition>' ...]
 *
 * `<export.csv>` is the pages export of `ocr-census.mts sql`; keep it in the
 * scratchpad. A condition is a regex, matched line by line, case ignored:
 *   '<regex>'     some line matches
 *   '3:<regex>'   at least 3 lines match
 *   '!<regex>'    no line matches
 *   '!3:<regex>'  fewer than 3 lines match
 *
 * One line per page: page type now (stored category in brackets), how many
 * instruments it names, the score-layout flags that are true, title, set.
 * Read the flags: wording a rule by how a page looks ("no staff labels") is
 * easy to get wrong. On 2026-12-11 two of four info sheets of a flex series
 * had a layout flag of a score, and a draft rule would have missed them.
 *
 *   ... page-census.mts pages.csv '\bpart\s*1\b' '\bpart\s*2\b' '\bpart\s*3\b' '\bpart\s*4\b' \
 *       '\bflex.*\bseri' '\binstrumentation\b' '!3:^\d{1,2}\s*[-–]\s*[a-z]'
 */
import { readFileSync } from "node:fs"
import { matchInstruments } from "../../../packages/parser/src/instruments.js"
import { readScoreLayout } from "../../../packages/parser/src/score.js"
import { executeParseStage } from "../../../packages/core/src/pipeline/stages/parse-stage.js"
import type { OcrLine } from "../../../packages/core/src/pipeline/stages/extract-stage.js"
import type { Clef } from "../../../packages/parser/src/index.js"

interface Page {
  id: string
  set: string
  title: string | null
  cat: string | null
  pageHeight: number | null
  detectedClef: Clef | null
  ocrText: string | null
  lines: OcrLine[] | null
  rawLines: OcrLine[] | null
}

const [csv, ...conditions] = process.argv.slice(2)
if (!csv || conditions.length === 0) {
  console.error("usage: page-census.mts <export.csv> '<condition>' ['<condition>' ...]   (see the header)")
  process.exit(1)
}
const tests = conditions.map((condition) => {
  const [, not, count, pattern] = /^(!?)(?:(\d+):)?(.*)$/s.exec(condition) ?? []
  const re = new RegExp(pattern, "iu")
  const atLeast = Number(count ?? 1)
  return (lines: string[]) => lines.filter((l) => re.test(l)).length >= atLeast !== (not === "!")
})

const pages = readFileSync(csv, "utf8")
  .split("\n")
  .slice(1)
  .filter((l) => l.trim().length > 0)
  .map((l) => JSON.parse(l.startsWith('"') ? l.slice(1, -1).replace(/""/g, '"') : l) as Page)
const hits = pages.filter((p) => {
  const lines = (p.rawLines ?? []).map((l) => l.text.trim())
  return tests.every((test) => test(lines))
})

const parsed = await executeParseStage({
  files: hits.map((p) => ({
    fileId: p.id,
    ocrText: p.ocrText ?? "",
    lines: p.lines ?? [],
    rawLines: p.rawLines ?? undefined,
    pageHeight: Number(p.pageHeight ?? 0),
    detectedClef: p.detectedClef ?? undefined,
  })),
})
const parseOf = new Map(parsed.results.map((r) => [r.fileId, r.parseResult]))

for (const page of hits) {
  const lines = page.rawLines ?? []
  const texts = lines.map((l) => l.text.trim())
  // Line by line, so a stacked label counts a little differently from `parse`.
  const named = new Set(texts.flatMap((t, i) => (matchInstruments([t]).entries.length > 0 ? [i] : [])))
  const layout = readScoreLayout(
    texts,
    named,
    { centerX: lines.map((l) => l.centerX), centerY: lines.map((l) => l.centerY), heights: lines.map((l) => l.height) },
    lines.map((l) => (page.pageHeight && l.centerY !== undefined ? l.centerY / page.pageHeight : undefined)),
  )
  const flags = Object.entries(layout).flatMap(([name, on]) => (on ? [name] : []))
  const read = parseOf.get(page.id)
  console.log(
    `${page.id}  ${read?.pageType ?? "-"} (${page.cat ?? "-"})  ${read?.instruments.length ?? 0} names  ` +
      `${flags.join("+") || "no layout"}  ${JSON.stringify((read?.title ?? "").slice(0, 50))}  [${page.title ?? page.set}]`,
  )
}
console.log(`${hits.length} of ${pages.length} pages`)
