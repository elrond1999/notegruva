/**
 * Library-wide census for a "numbered heading" page-order rule: in which done
 * sets do the pages of one voice carry 3+ different numbered headings
 * ("5. Stille Nacht"), and for those, does ordering by the lowest number on
 * each page agree with the app's order today and with scan order? Also lists
 * voices with exactly 2 different numbers (thin evidence; eyeball them, a
 * voice label like "2. Clarinet" must not show up here). Read-only.
 *
 *   npx tsx .claude/skills/diagnose/song-number-census.mts
 *
 * 2026-12-15: 125 done sets, 2,684 part pages; the rule acts on 2 sets.
 */
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { sortPagesInPart } from "../../../apps/web/src/lib/page-order.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
let rows: any[]
{
  const q = `select json_agg(json_build_object('set', f.note_set_id, 'title', ns.title, 'id', f.id, 'so', f.sort_order,
    'inst', f.assigned_instrument, 'po', f.clean_analysis->'pageOrder', 'rm', f.clean_analysis->'rehearsalMarks',
    'heads', (select json_agg(json_build_array((regexp_match(l->>'text', '^([0-9]{1,2})[.] ?[A-Z]'))[1]::int,
                round(100 * (l->>'centerY')::numeric / nullif((sr.result->>'pageHeight')::numeric, 0)), left(l->>'text', 44))
                order by (l->>'centerY')::numeric)
              from jsonb_array_elements(sr.result->'rawLines') l where l->>'text' ~ '^[0-9]{1,2}[.] ?[A-Z]')))
    from files f join note_sets ns on ns.id = f.note_set_id
    left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
    where f.page_category = 'instrument' and f.ignored_at is null and f.duplicate_of_id is null and ns.pipeline_status = 'done'`
  const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", q], { encoding: "utf8", maxBuffer: 1 << 30 })
  const body = csv.slice(csv.indexOf("\n") + 1).trim()
  rows = JSON.parse(body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body)
}
const sets = new Map<string, { title: string; voices: Map<string, any[]> }>()
for (const r of rows) {
  const a = r.inst ?? {}
  const vk = `${a.name}|${a.voice}|${a.part ?? ""}|${a.key ?? ""}`
  if (!sets.has(r.set)) sets.set(r.set, { title: r.title, voices: new Map() })
  const v = sets.get(r.set)!.voices
  v.set(vk, [...(v.get(vk) ?? []), r])
}
const num = (r: any): number | null => (r.heads?.length ? Math.min(...r.heads.map((h: any) => h[0])) : null)
let totalVoices = 0, totalPages = rows.length
const out: string[] = []
const twoValue: string[] = []
for (const [sid, s] of sets) {
  let bookVoices = 0, fixed = 0, vsApp = { same: 0, opp: 0 }, vsScan = { same: 0, opp: 0 }, pages = 0, example = ""
  for (const [vk, list] of s.voices) {
    totalVoices++
    list.sort((a, b) => a.so - b.so)
    const withNum = list.filter((r) => num(r) !== null)
    const distinct = new Set(withNum.map(num)).size
    if (withNum.length >= 2 && distinct === 2 && list.length >= 2) twoValue.push(`${s.title} / ${vk}: ${withNum.map((r) => `${num(r)}@${r.heads[0][1]}% "${r.heads[0][2]}"`).join(" ; ").slice(0, 200)}`)
    if (withNum.length < 3 || distinct < 3) continue
    bookVoices++; pages += list.length
    const shown = sortPagesInPart(list.map((r) => ({ id: r.id, sortOrder: r.so, assignedInstrument: r.inst, analysis: { pageOrder: r.po, rehearsalMarks: r.rm } })) as never[]) as any[]
    const rank = new Map(shown.map((p, i) => [p.id, i]))
    let changed = false
    for (let i = 0; i < withNum.length; i++) for (let j = i + 1; j < withNum.length; j++) {
      const a = withNum[i], b = withNum[j]
      if (num(a) === num(b)) continue
      const ruleSaysAFirst = num(a)! < num(b)!
      const appSaysAFirst = rank.get(a.id)! < rank.get(b.id)!
      if (ruleSaysAFirst === appSaysAFirst) vsApp.same++; else { vsApp.opp++; changed = true }
      if (ruleSaysAFirst) vsScan.same++; else vsScan.opp++ // a is before b in scan order
    }
    if (changed) fixed++
    if (!example) example = withNum.slice(0, 3).map((r) => `"${r.heads[0][2]}"`).join(" ")
  }
  if (bookVoices) out.push(`${String(bookVoices).padStart(3)} voices, ${String(pages).padStart(4)} pages | rule vs app: ${vsApp.same} same, ${vsApp.opp} opposite (${fixed} voices re-ordered) | rule vs scan: ${vsScan.same} same, ${vsScan.opp} opposite | ${s.title.slice(0, 34)} [${sid}]\n        e.g. ${example.slice(0, 150)}`)
}
console.log(`library: ${sets.size} done sets, ${totalVoices} voices, ${totalPages} part pages`)
console.log(`sets with a voice whose pages carry 3+ different numbered headings: ${out.length}\n`)
console.log(out.join("\n"))
console.log(`\nvoices with exactly 2 different numbers (rule would act on thin evidence): ${twoValue.length}`)
for (const t of twoValue.slice(0, 14)) console.log("   " + t)
