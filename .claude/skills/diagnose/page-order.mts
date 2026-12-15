/**
 * Print the order the app shows each voice's pages in, next to scan order.
 *
 *   npx tsx .claude/skills/diagnose/page-order.mts <noteSetId>
 *
 * Runs the app's own `sortPagesInPart` (apps/web/src/lib/page-order.ts) on
 * the stored pages of a set (instrument pages, not ignored, not a duplicate),
 * so the output is the order a member sees, without a browser. Per voice it
 * prints two lines, scan order and shown order, one cell per page:
 *
 *   <sort_order>[hints]{numbered headings}
 *
 * hints: `p3` printed page number, `F` first-page sign, `b92` bar-number
 * hint, `M` dragged by a person. Numbered headings are the "5. Stille Nacht"
 * lines OCR read on the page (song numbers of a song book), joined with `+`.
 * A voice whose shown order differs from scan order is marked `<< differs`.
 * That is not proof of a bug (a stack fed back sides first is rightly
 * re-ordered): read the cells.
 *
 * Reads through `prod-sql.sh` (read-only transaction), so it is allowed in
 * auto mode. `page-order.ts` imports types only, so nothing needs building.
 */
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { sortPagesInPart, type PageOrderHints } from "../../../apps/web/src/lib/page-order.ts"

const noteSetId = process.argv[2]
if (!noteSetId || !/^[\w-]+$/.test(noteSetId)) {
  console.error("usage: page-order.mts <noteSetId>")
  process.exit(2)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const query = `select coalesce(json_agg(json_build_object(
    'id', f.id, 'sortOrder', f.sort_order, 'assignedInstrument', f.assigned_instrument,
    'analysis', json_build_object('pageOrder', f.clean_analysis->'pageOrder',
                                  'rehearsalMarks', f.clean_analysis->'rehearsalMarks'),
    'headings', (select string_agg((regexp_match(l->>'text', '^([0-9]{1,2})[.] ?[A-Z]'))[1], '+'
                                   order by (l->>'centerY')::numeric)
                 from jsonb_array_elements(sr.result->'rawLines') l
                 where l->>'text' ~ '^[0-9]{1,2}[.] ?[A-Z]')
  ) order by f.sort_order), '[]'::json)
  from files f left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
  where f.note_set_id = '${noteSetId}' and f.page_category = 'instrument'
    and f.ignored_at is null and f.duplicate_of_id is null`

const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", query], {
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
})
// One column, one row: a header line, then the JSON as a quoted CSV field.
const body = csv.slice(csv.indexOf("\n") + 1).trim()
const json = body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body

interface Page {
  id: string
  sortOrder: number | null
  assignedInstrument: { name?: string; voice?: number; part?: string; key?: string; pageIndex?: number } | null
  analysis: { pageOrder?: PageOrderHints | null; rehearsalMarks?: unknown } | null
  headings: string | null
}
const pages = JSON.parse(json) as Page[]
if (pages.length === 0) {
  console.error(`no instrument pages in note set ${noteSetId}`)
  process.exit(1)
}

function cell(p: Page): string {
  const h = p.analysis?.pageOrder ?? {}
  const page = p.assignedInstrument?.pageIndex ?? h.page
  const hints = [
    page !== undefined ? `p${page}` : "",
    h.first ? "F" : "",
    h.bar !== undefined ? `b${h.bar}` : "",
    h.manual ? "M" : "",
  ].join("")
  return `${p.sortOrder}[${hints}]${p.headings ? `{${p.headings}}` : ""}`
}

const byVoice = new Map<string, Page[]>()
for (const p of pages) {
  const a = p.assignedInstrument
  const key = a
    ? `${a.name ?? "?"} v${a.voice ?? ""}${a.part ? ` part ${a.part}` : ""}${a.key ? ` in ${a.key}` : ""}`
    : "(no voice)"
  byVoice.set(key, [...(byVoice.get(key) ?? []), p])
}

let differs = 0
for (const [voice, list] of byVoice) {
  // The app's own types want a full PageEntry; the sort reads only these fields.
  const shown = sortPagesInPart(list as never[]) as Page[]
  const scanLine = list.map(cell).join(" | ")
  const shownLine = shown.map(cell).join(" | ")
  const same = scanLine === shownLine
  if (!same) differs++
  console.log(`${voice} (${list.length} pages)${same ? "" : "   << differs"}`)
  console.log(`  scan:  ${scanLine}`)
  if (!same) console.log(`  shown: ${shownLine}`)
}
console.log(`\n${differs} of ${byVoice.size} voices shown in another order than scanned`)
