/**
 * Score the page-order rules on every pair of pages whose true order is
 * known: two pages of one voice with different printed page numbers. The
 * page number is taken away, the app's own `sortPagesInPart` orders the
 * voice by its other rules, and each pair counts as right or wrong.
 * Read-only, whole library (done sets, part pages in use).
 *
 *   npx tsx .claude/skills/diagnose/page-order-pairs.mts
 *
 * Run it before and after a change to `apps/web/src/lib/page-order.ts` or to
 * `barNumberHint` in `packages/parser/src/footer.ts`: both are imported from
 * this checkout. Three lines are printed:
 *
 * - scan order alone (the floor);
 * - the stored hints (`clean_analysis.pageOrder`, as written at each set's
 *   last analysis);
 * - the stored hints with `bar` read again from the stored `rawLines` by this
 *   checkout's parser, so a parser change shows without re-analysing a set.
 *
 * It also counts the voices whose order depends on the order the pages are
 * handed in (sorted from scan order and from the reverse): above zero means
 * the sort is not one consistent order.
 *
 * 2026-12-15, before the song book change: 831 pairs; scan order 615 right,
 * stored hints 764 right and 67 wrong, bar re-read 791 and 40. The gap
 * between the last two is stale stored hints (101 pages in 9 sets), not a
 * rule: to judge a rule change, compare the "re-read" line before and after.
 */
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { sortPagesInPart } from "../../../apps/web/src/lib/page-order.ts"
import { barNumberHint } from "../../../packages/parser/src/footer.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
const query = `select json_agg(json_build_object('set', f.note_set_id, 'title', ns.title, 'id', f.id, 'so', f.sort_order,
    'inst', f.assigned_instrument, 'po', f.clean_analysis->'pageOrder', 'rm', f.clean_analysis->'rehearsalMarks',
    'h', (sr.result->>'pageHeight')::numeric,
    'lines', (select json_agg(json_build_array(l->>'text', (l->>'centerY')::numeric)) from jsonb_array_elements(sr.result->'rawLines') l)))
  from files f join note_sets ns on ns.id = f.note_set_id
  left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
  where f.page_category = 'instrument' and f.ignored_at is null and f.duplicate_of_id is null and ns.pipeline_status = 'done'`
const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", query], { encoding: "utf8", maxBuffer: 1 << 30 })
// One column, one row: a header line, then the JSON as a quoted CSV field.
const body = csv.slice(csv.indexOf("\n") + 1).trim()

interface Row {
  set: string
  title: string
  id: string
  so: number
  inst: { name?: string; voice?: number; part?: string; key?: string; clef?: string; pageIndex?: number } | null
  po: { page?: number; first?: boolean; bar?: number; manual?: boolean } | null
  rm: unknown
  h: number | null
  lines: [string, number][] | null
}
const rows = JSON.parse(body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body) as Row[]

const voices = new Map<string, Row[]>()
for (const r of rows) {
  if (!r.inst) continue
  const a = r.inst
  const key = `${r.set}|${a.name}|${a.voice}|${a.part ?? ""}|${a.key ?? ""}|${a.clef ?? ""}`
  voices.set(key, [...(voices.get(key) ?? []), r])
}
for (const list of voices.values()) list.sort((a, b) => a.so - b.so || a.id.localeCompare(b.id))

const pageNo = (r: Row): number => r.inst?.pageIndex ?? r.po?.page ?? 1
const reread = (r: Row): number | undefined =>
  barNumberHint((r.lines ?? []).map(([text, centerY]) => ({ text, centerY })), r.h ?? 0)

/** The page as the app's sort wants it, with its page number taken away. */
function entry(r: Row, bar: "stored" | "reread") {
  const { page: _page, bar: storedBar, ...rest } = r.po ?? {}
  const value = bar === "stored" ? storedBar : reread(r)
  const { pageIndex: _pageIndex, ...inst } = r.inst ?? {}
  return {
    id: r.id,
    sortOrder: r.so,
    assignedInstrument: inst,
    analysis: { pageOrder: { ...rest, ...(value !== undefined ? { bar: value } : {}) }, rehearsalMarks: r.rm ?? undefined },
  }
}
type Order = (list: Row[]) => string[]
const bySort =
  (bar: "stored" | "reread"): Order =>
  (list) =>
    (sortPagesInPart(list.map((r) => entry(r, bar)) as never[]) as { id: string }[]).map((e) => e.id)

function score(label: string, order: Order): void {
  let right = 0
  let wrong = 0
  for (const list of voices.values()) {
    const known = list.filter((r) => !r.po?.manual)
    if (new Set(known.map(pageNo)).size < 2) continue
    const rank = new Map(order(known).map((id, i) => [id, i]))
    for (let i = 0; i < known.length; i++)
      for (let j = i + 1; j < known.length; j++) {
        const a = known[i]
        const b = known[j]
        if (pageNo(a) === pageNo(b)) continue
        if (rank.get(a.id)! < rank.get(b.id)! === pageNo(a) < pageNo(b)) right++
        else wrong++
      }
  }
  console.log(`${label.padEnd(34)} ${right} right, ${wrong} wrong of ${right + wrong} pairs`)
}

console.log(`${rows.length} part pages, ${voices.size} voices`)
score("scan order alone", (list) => list.map((r) => r.id))
score("stored hints", bySort("stored"))
score("bar re-read by this checkout", bySort("reread"))

// With the real page numbers: does the order depend on the input order?
let unstable = 0
let multi = 0
const names: string[] = []
for (const list of voices.values()) {
  if (list.length < 3 || list.some((r) => r.po?.manual)) continue
  multi++
  const asApp = (r: Row) => ({ id: r.id, sortOrder: r.so, assignedInstrument: r.inst, analysis: { pageOrder: r.po ?? undefined, rehearsalMarks: r.rm ?? undefined } })
  const forward = (sortPagesInPart(list.map(asApp) as never[]) as { id: string }[]).map((e) => e.id).join()
  const backward = (sortPagesInPart([...list].reverse().map(asApp) as never[]) as { id: string }[]).map((e) => e.id).join()
  if (forward !== backward) {
    unstable++
    names.push(`${list[0].title} / ${list[0].inst?.name} ${list[0].inst?.voice ?? ""}`)
  }
}
console.log(`\n${unstable} of ${multi} voices with 3+ pages sort differently when the pages come in reverse`)
for (const n of names.slice(0, 12)) console.log(`   ${n}`)
