/**
 * Count the OCR lines of every stored page that match a pattern: how often
 * does a line shape occur, where on the page, and in which sets? Use it to
 * size a suspected parser weakness before fixing it ("is 'Percussion by
 * <name>' printed anywhere else?") and to check that a new alias or rule does
 * not also hit lines it should leave alone ("where else does 'toms' stand?").
 *
 *   npx tsx .claude/skills/diagnose/line-census.mts <export.csv> '<regex>' [--reads]
 *
 * `<export.csv>` is any export with `rawLines` per page: the one of
 * `apps/web/scripts/replay-dedupe.mts sql` or of `ocr-census.mts sql` (pages).
 * Keep it in the scratchpad: it holds the OCR text of every page. The regex is
 * matched without regard to case. Run from the repo root.
 *
 * One line of output per distinct text: how many times it was read, how far
 * down the page (share of the page height, lowest to highest), the text, and
 * up to three set titles. `--reads` keeps only the lines the instrument
 * matcher reads as an instrument when the line stands alone, and prints what
 * it reads (parser source, so a change in the working tree counts at once).
 *
 * On 2026-12-10 this found that a credit read as a label ("Percussion by
 * ...", "Perc. arr. by ...") stands on pages of three pieces only, and that a
 * bare "Toms" is an equipment note on dozens of pages, so only "Quad Toms" and
 * "Quint Toms" could be taught as part names.
 */
import { readFileSync } from "node:fs"
import { matchInstruments } from "../../../packages/parser/src/index.js"

interface Line { text?: string; centerY?: number }
interface Page { set: string; title: string | null; pageHeight?: number | null; rawLines: Line[] | null }

const args = process.argv.slice(2)
const reads = args.includes("--reads")
const [csv, pattern] = args.filter((a) => a !== "--reads")
if (!csv || !pattern) {
  console.error("usage: line-census.mts <export.csv> '<regex>' [--reads]")
  process.exit(1)
}
const re = new RegExp(pattern, "i")

// The export is one JSON object per row, quoted the csv way.
const pages = readFileSync(csv, "utf8")
  .split("\n")
  .slice(1)
  .filter((l) => l.trim().length > 0)
  .map((l) => JSON.parse(l.startsWith('"') ? l.slice(1, -1).replace(/""/g, '"') : l) as Page)

interface Seen { count: number; sets: Set<string>; top: number; bottom: number; reads: string }
const seen = new Map<string, Seen>()
for (const page of pages) {
  for (const line of page.rawLines ?? []) {
    const text = (line.text ?? "").trim()
    if (!re.test(text)) continue
    let entry = seen.get(text)
    if (!entry) {
      const read = reads
        ? matchInstruments([text]).entries.map((e) => `${e.name} ${e.voice}`).join(", ")
        : ""
      entry = { count: 0, sets: new Set(), top: Infinity, bottom: -Infinity, reads: read }
      seen.set(text, entry)
    }
    const y = page.pageHeight ? (line.centerY ?? 0) / page.pageHeight : NaN
    entry.count++
    entry.sets.add(page.title ?? page.set)
    if (!Number.isNaN(y)) {
      entry.top = Math.min(entry.top, y)
      entry.bottom = Math.max(entry.bottom, y)
    }
  }
}

const rows = [...seen.entries()]
  .filter(([, s]) => !reads || s.reads !== "")
  .sort((a, b) => a[0].localeCompare(b[0]))
let total = 0
for (const [text, s] of rows) {
  total += s.count
  const where = Number.isFinite(s.top) ? `y=${s.top.toFixed(2)}-${s.bottom.toFixed(2)}` : "y=?"
  const read = reads ? `  reads: ${s.reads}` : ""
  console.log(`${String(s.count).padStart(5)} ${where} ${text.slice(0, 120)}${read}   [${[...s.sets].slice(0, 3).join("; ")}]`)
}
console.log(`${pages.length} pages, ${rows.length} distinct lines, ${total} lines in all`)
