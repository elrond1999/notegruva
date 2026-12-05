/**
 * Diff the full parse result of every stored page: an old parser build
 * against the current one. Stronger than comparing two `ocr-census.mts pages`
 * outputs, which only show summaries: this compares every entry, raw text,
 * title and score.
 *
 *   # 1. export once (see SKILL.md, *Census of every page*) into <dir>/pages.csv
 *   # 2. build the old parser and keep its dist:
 *   git show origin/main:packages/parser/src/instruments.ts > packages/parser/src/instruments.ts
 *   pnpm --filter @notegruva/parser build && cp -R packages/parser/dist <dir>/dist-old
 *   git checkout -- packages/parser/src/instruments.ts && pnpm --filter @notegruva/parser build
 *   # 3. diff
 *   npx tsx .claude/skills/diagnose/parse-diff.mts <dir>/dist-old <dir>/pages.csv
 *
 * Prints each changed page (id, set, title, category) with the lines of the
 * JSON result that left ("-") and came ("+"), then the totals.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

interface OcrLine { text: string; height: number; centerY: number; centerX?: number }
interface Page {
  id: string; set: string; title: string | null; cat: string | null
  pageHeight: number | null; detectedClef: string | null; ocrText: string | null
  lines: OcrLine[] | null; rawLines: OcrLine[] | null
}
type Parse = (...args: unknown[]) => unknown

const [oldDist, csv] = process.argv.slice(2)
if (!oldDist || !csv) {
  console.error("usage: parse-diff.mts <old parser dist dir> <pages.csv>")
  process.exit(1)
}
const load = async (dir: string): Promise<Parse> =>
  ((await import(pathToFileURL(resolve(dir, "index.js")).href)) as { parse: Parse }).parse
const oldParse = await load(oldDist)
const newParse = await load(resolve(import.meta.dirname, "../../../packages/parser/dist"))

const pages = readFileSync(csv, "utf8")
  .split("\n")
  .slice(1)
  .filter((l) => l.trim().length > 0)
  .map((l) => JSON.parse(l.startsWith('"') ? l.slice(1, -1).replace(/""/g, '"') : l) as Page)

const strip = (t: string) =>
  t.replace(/\[(treble|bass|c|percussion)-clef\]/gi, "").replace(/\[key:[A-Ga-g][b#]?\]/g, "").replace(/ {2,}/g, " ").trim()

/** The same call the parse stage (and `ocr-census.mts`) makes. */
function run(parse: Parse, p: Page): string[] {
  const lines = p.lines ?? []
  const raw = p.rawLines ?? []
  const ph = p.pageHeight ?? 0
  const result = parse(
    strip(p.ocrText ?? ""),
    lines.map((l) => l.height),
    ph > 0 ? lines.map((l) => l.centerY / ph) : undefined,
    p.rawLines
      ? {
          text: raw.map((l) => l.text).join("\n"),
          lineHeights: raw.map((l) => l.height),
          lineYPositions: ph > 0 ? raw.map((l) => l.centerY / ph) : undefined,
          geometry: {
            centerX: raw.map((l) => l.centerX),
            centerY: raw.map((l) => l.centerY),
            heights: raw.map((l) => l.height),
          },
        }
      : undefined,
    p.detectedClef ?? undefined,
  )
  return JSON.stringify(result, null, 1).split("\n")
}

let changed = 0
for (const p of pages) {
  const before = run(oldParse, p)
  const after = run(newParse, p)
  if (before.join("\n") === after.join("\n")) continue
  changed++
  console.log(`CHANGED ${p.id} set ${p.set} "${p.title ?? ""}" ${p.cat ?? "none"}`)
  for (const l of before.filter((x) => !after.includes(x))) console.log(`  - ${l.trim()}`)
  for (const l of after.filter((x) => !before.includes(x))) console.log(`  + ${l.trim()}`)
}
console.log(`${pages.length} pages, ${changed} changed`)
