/**
 * Score one model answer (the JSON of set-map-prompt.md) against a set's
 * stored data. Read-only, through prod-sql.sh.
 *
 *   npx tsx .claude/skills/diagnose/set-map-score.mts <dir> <noteSetId> <answer.json> [--truth=song|roman|app] [--voice=<name>]
 *
 * <dir> is the folder set-map-input.mts wrote (key.json). Counts pairs of
 * pages of one voice as right / wrong / undecided for: the model's `seq`, the
 * model's `lineRegex` run as code, the app's order today (sortPagesInPart)
 * and scan order. `--truth` picks the yardstick: `song` = lowest "12. Title"
 * heading on the page, `roman` = lowest "IV Title" heading (a page listing 5+
 * of them is the cover), `app` (default) = printed page number, else the
 * first-page sign; with `app` the app scores 100 % by definition. Then prints
 * the model's gaps and label doubts. `--voice` prints that voice page by page.
 */
import { readFileSync, existsSync } from "node:fs"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { sortPagesInPart } from "../../../apps/web/src/lib/page-order.ts"

const flags = process.argv.slice(2).filter((a) => a.startsWith("--"))
const [dir, noteSetId, answerName] = process.argv.slice(2).filter((a) => !a.startsWith("--"))
if (!dir || !noteSetId || !/^[\w-]+$/.test(noteSetId) || !answerName) {
  console.error("usage: set-map-score.mts <dir> <noteSetId> <answer.json> [--truth=song|roman|app] [--voice=<name>]")
  process.exit(2)
}
const flag = (name: string) => flags.find((f) => f.startsWith(`--${name}=`))?.slice(name.length + 3)
const here = path.dirname(fileURLToPath(import.meta.url))
const key: Record<string, { fileId: string; so: number; cat: string | null; voice: string; lines: string[] }> = JSON.parse(readFileSync(path.join(dir, "key.json"), "utf8"))
const extraPath = path.join(dir, "extra.json")
let extra: Record<string, { assignedInstrument: any; analysis: any }>
if (existsSync(extraPath)) extra = JSON.parse(readFileSync(extraPath, "utf8"))
else {
  const q = `select json_object_agg(f.id, json_build_object('assignedInstrument', f.assigned_instrument, 'analysis', json_build_object('pageOrder', f.clean_analysis->'pageOrder', 'rehearsalMarks', f.clean_analysis->'rehearsalMarks'))) from files f where f.note_set_id = '${noteSetId}'`
  const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", q], { encoding: "utf8", maxBuffer: 1 << 29 })
  const body = csv.slice(csv.indexOf("\n") + 1).trim()
  extra = JSON.parse(body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body)
}
const raw = readFileSync(path.join(dir, answerName), "utf8").trim().replace(/^```(?:json)?\s*|\s*```$/g, "")
const ans = JSON.parse(raw)

const ids = Object.keys(key)
const seen = new Map<string, number>()
for (const p of ans.pages ?? []) seen.set(p.id, (seen.get(p.id) ?? 0) + 1)
const missing = ids.filter((i) => !seen.has(i))
const dup = [...seen].filter(([, n]) => n > 1).map(([i]) => i)
const unknown = [...seen.keys()].filter((i) => !key[i])
console.log(`== ${answerName}: kind=${ans.kind} signal=${ans.sequence?.signal} pagesPerVoice=${ans.pagesPerVoice} contents=${(ans.contents ?? []).length}`)
console.log(`   summary: ${ans.summary}`)
console.log(`   sequence: ${ans.sequence?.description}`)
console.log(`   lineRegex: ${ans.sequence?.lineRegex}`)
console.log(`   pages answered ${seen.size}/${ids.length}; missing ${missing.length}, duplicated ${dup.length}, unknown ids ${unknown.length}; seq null on ${(ans.pages ?? []).filter((p: any) => p.seq === null || p.seq === undefined).length}`)

const modelSeq = new Map<string, number | null>((ans.pages ?? []).map((p: any) => [p.id, typeof p.seq === "number" ? p.seq : null]))
let re: RegExp | null = null
try { if (ans.sequence?.lineRegex) re = new RegExp(ans.sequence.lineRegex) } catch { console.log("   lineRegex does not compile") }
const regexSeq = new Map<string, number | null>()
for (const id of ids) {
  let v: number | null = null
  if (re) for (const line of key[id].lines) { const m = re.exec(line); if (m && m[1] !== undefined) { const n = toNum(m[1]); if (n !== null) { v = n; break } } }
  regexSeq.set(id, v)
}

function toNum(t: string): number | null {
  if (/^\d+$/.test(t)) return Number(t)
  const R: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 }
  if (!/^[IVXL]+$/.test(t)) return null
  let n = 0
  for (let i = 0; i < t.length; i++) { const a = R[t[i]], b = R[t[i + 1]] ?? 0; n += a < b ? -a : a }
  return n
}
type Tally = { ok: number; bad: number; open: number }
const tally = (): Tally => ({ ok: 0, bad: 0, open: 0 })
function pairs(list: string[], value: (id: string) => number | null, t: Tally, only?: (a: string, b: string) => boolean) {
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    if (only && !only(list[i], list[j])) continue
    const a = value(list[i]), b = value(list[j])
    if (a === null || b === null || a === b) t.open++
    else if (a < b) t.ok++
    else t.bad++
  }
}
const groups = new Map<string, string[]>()
for (const id of ids) {
  const k = key[id].cat === "instrument" ? key[id].voice : `[${key[id].cat ?? "unknown"}]`
  groups.set(k, [...(groups.get(k) ?? []), id])
}
const partT = { model: tally(), regex: tally(), app: tally() }
const otherT = { model: tally(), regex: tally() }
const printedT = { model: tally(), regex: tally(), scan: tally(), app: tally() }
const wrongVoices: string[] = []
for (const [g, list] of groups) {
  list.sort((a, b) => key[a].so - key[b].so) // scan order = reference
  const isPart = !g.startsWith("[")
  const appRank = new Map<string, number>()
  if (isPart) {
    const shown = sortPagesInPart(list.map((id) => ({ id: key[id].fileId, sortOrder: key[id].so, ...extra[key[id].fileId] })) as never[]) as any[]
    shown.forEach((p, i) => appRank.set(p.id, i))
  }
  const before = isPart ? { ...partT.model } : null
  pairs(list, (id) => modelSeq.get(id) ?? null, isPart ? partT.model : otherT.model)
  pairs(list, (id) => regexSeq.get(id) ?? null, isPart ? partT.regex : otherT.regex)
  if (isPart) {
    pairs(list, (id) => appRank.get(key[id].fileId) ?? null, partT.app)
    if (before && partT.model.bad > before.bad) wrongVoices.push(g)
    // Pairs whose true order is known from two different printed page numbers.
    const printed = (id: string) => extra[key[id].fileId]?.assignedInstrument?.pageIndex ?? extra[key[id].fileId]?.analysis?.pageOrder?.page ?? null
    const byPrinted = [...list].filter((id) => printed(id) !== null).sort((a, b) => printed(a) - printed(b))
    const known = (a: string, b: string) => printed(a) !== printed(b)
    pairs(byPrinted, (id) => modelSeq.get(id) ?? null, printedT.model, known)
    pairs(byPrinted, (id) => regexSeq.get(id) ?? null, printedT.regex, known)
    pairs(byPrinted, (id) => key[id].so, printedT.scan, known)
    pairs(byPrinted, (id) => appRank.get(key[id].fileId) ?? null, printedT.app, known)
  }
}
// An order read from the text by a rule written for this one set (my own reading,
// not the model's): the yardstick for "is the order right".
const truthKind = flag("truth") ?? "app"
function truth(id: string): number | null {
  const lines = key[id].lines
  const ex = extra[key[id].fileId]
  if (truthKind === "song") {
    const ns = lines.map((l) => /^(\d{1,2})[.] ?[A-Z]/.exec(l)?.[1]).filter(Boolean).map(Number)
    return ns.length ? Math.min(...ns) : null
  }
  if (truthKind === "roman") {
    const ns = lines.map((l) => /^(VII|VI|IV|V|III|II|Il|I)\b[ -]+[A-Z]/.exec(l)?.[1]).filter(Boolean).map((t) => toNum(t!.replace("l", "I"))!)
    if (new Set(ns).size >= 5) return 0 // the cover lists every exercise
    return ns.length ? Math.min(...ns) : null
  }
  const printed = ex?.assignedInstrument?.pageIndex ?? ex?.analysis?.pageOrder?.page
  if (printed != null) return printed
  return ex?.analysis?.pageOrder?.first ? 1 : null
}
const tT = { model: tally(), regex: tally(), app: tally(), scan: tally() }
for (const [g, list] of groups) {
  if (g.startsWith("[")) continue
  const byTruth = list.filter((id) => truth(id) !== null).sort((a, b) => truth(a)! - truth(b)!)
  const known = (a: string, b: string) => truth(a) !== truth(b)
  const shown = sortPagesInPart(list.map((id) => ({ id: key[id].fileId, sortOrder: key[id].so, ...extra[key[id].fileId] })) as never[]) as any[]
  const rank = new Map<string, number>(shown.map((p, i) => [p.id, i]))
  pairs(byTruth, (id) => modelSeq.get(id) ?? null, tT.model, known)
  pairs(byTruth, (id) => regexSeq.get(id) ?? null, tT.regex, known)
  pairs(byTruth, (id) => rank.get(key[id].fileId) ?? null, tT.app, known)
  pairs(byTruth, (id) => key[id].so, tT.scan, known)
}
const f = (t: Tally) => `${t.ok}/${t.bad}/${t.open}`
console.log(`   PART pages, pairs within a voice, against scan order:`)
console.log(`     model seq:    ${f(partT.model)}`)
console.log(`     model regex:  ${f(partT.regex)}`)
console.log(`     app today:    ${f(partT.app)}`)
console.log(`   pairs with two different PRINTED page numbers (true order known): model ${f(printedT.model)} | regex ${f(printedT.regex)} | scan ${f(printedT.scan)} | app ${f(printedT.app)}`)
console.log(`   PART pairs against the yardstick --truth=${truthKind} (right / wrong / undecided):`)
console.log(`     model seq ${f(tT.model)} | model regex ${f(tT.regex)} | app today ${f(tT.app)} | scan order ${f(tT.scan)}`)
console.log(`   NON-part pages (score, cover...), against scan order: model ${f(otherT.model)} | regex ${f(otherT.regex)}`)
if (wrongVoices.length) console.log(`   voices where model differs from scan order: ${wrongVoices.join("; ")}`)
console.log(`   gaps (${(ans.gaps ?? []).length}):`)
for (const g of ans.gaps ?? []) console.log(`     - [${g.confidence}] ${g.what}  << ${String(g.evidence).slice(0, 220)}`)
console.log(`   labelDoubts (${(ans.labelDoubts ?? []).length}):`)
for (const d of (ans.labelDoubts ?? []).slice(0, 12)) console.log(`     - ${d.id} (${key[d.id]?.voice ?? "?"}, ${key[d.id]?.cat}): ${String(d.why).slice(0, 180)}`)

const want = flag("voice")
if (want) {
  const basis = new Map<string, string>((ans.pages ?? []).map((p: any) => [p.id, p.basis]))
  for (const [g, list] of groups) {
    if (!g.toLowerCase().includes(want.toLowerCase())) continue
    console.log(`\n   -- ${g}, in scan order`)
    for (const id of list) {
      console.log(`   ${id} so=${key[id].so} model=${modelSeq.get(id)} (${basis.get(id)}) regex=${regexSeq.get(id)}`)
      console.log(`        ${key[id].lines.slice(0, 9).map((l) => l.slice(0, 40)).join(" / ")}`)
    }
  }
}
