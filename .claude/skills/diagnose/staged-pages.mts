/**
 * List every unsorted page (the staging area, *Usorterte sider*) with what is
 * printed on it: the parsed title and page type, the footer fingerprints, and
 * the raw top (first 15%) and bottom (last 12%) OCR lines. The bottom lines
 * show running footers ("Highlights from Frozen - 2"), which grouping does not
 * use as evidence, so this is where a person's "this page says which song"
 * shows up. Read-only, through prod-sql.sh.
 *
 *   npx tsx .claude/skills/diagnose/staged-pages.mts            # every holder of every org
 *   npx tsx .claude/skills/diagnose/staged-pages.mts <holderId> # one holder (staging_note_set_id)
 *
 * Holders are the staging sets of grouped batches with unsorted_pages > 0.
 * To see why grouping left them, replay the batch
 * (apps/web/scripts/replay-batch-grouping.mts) and shrink a case with
 * minimize-grouping.mts.
 */
import { execFileSync } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { footerFingerprints, parse, type OcrLine } from "../../../packages/parser/src/index.js"

const here = dirname(fileURLToPath(import.meta.url))
const sql = (q: string) => execFileSync(join(here, "prod-sql.sh"), ["--csv", q], { encoding: "utf8", maxBuffer: 1 << 28 })

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = "", quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else cell += c
    } else if (c === '"') quoted = true
    else if (c === ",") { row.push(cell); cell = "" }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = "" }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.slice(1)
}

const holderArg = process.argv[2]
if (holderArg && !/^[\w-]+$/.test(holderArg)) throw new Error("holder id: letters, digits, _ and - only")
const holders = holderArg
  ? `('${holderArg}')`
  : "(select staging_note_set_id from ingest_batches where status = 'grouped' and unsorted_pages > 0)"

const rows = parseCsv(
  sql(`select f.note_set_id, f.sort_order, f.id, f.duplicate_of_id is not null, sr.result->'rawLines', sr.result->>'pageHeight'
       from files f left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
       where f.note_set_id in ${holders} order by f.note_set_id, f.sort_order`),
)
let holder = ""
for (const [setId, sort, id, dup, raw, height] of rows) {
  if (setId !== holder) console.log(`\n== holder ${(holder = setId)}`)
  const lines: OcrLine[] = raw ? JSON.parse(raw) : []
  const h = Number(height) || Math.max(1, ...lines.map((l) => l.centerY + l.height / 2))
  const byY = [...lines].sort((a, b) => a.centerY - b.centerY)
  const band = (from: number, to: number) => byY.filter((l) => l.centerY / h >= from && l.centerY / h <= to).map((l) => l.text)
  const p = parse(band(0, 0.2).join("\n"))
  console.log(
    [sort, id, dup === "t" ? "DUP" : "", `title=${p.title}`, `type=${p.pageType ?? "-"}`,
     `fp=${footerFingerprints(lines, h).join(",")}`, `TOP=${band(0, 0.15).join(" | ").slice(0, 160)}`,
     `BOT=${band(0.88, 1).join(" | ").slice(0, 160)}`].join("\t"),
  )
}
