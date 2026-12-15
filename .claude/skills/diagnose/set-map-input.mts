/**
 * Build the text a "set map" model call would get for one note set: one block
 * per page (guessed type and voice, then the OCR lines top to bottom), pages
 * shuffled with a fixed seed, no scan order. A footer line with no digit is
 * left out (name stamps). Read-only, through prod-sql.sh.
 *
 *   npx tsx .claude/skills/diagnose/set-map-input.mts <noteSetId> <outDir>
 *
 * Writes <outDir>/input.txt (for the model) and <outDir>/key.json (page id ->
 * file, scan position, voice, lines; for set-map-score.mts). See SKILL.md,
 * "Trying a model on a set's OCR text".
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const [id, out] = process.argv.slice(2)
if (!id || !/^[\w-]+$/.test(id) || !out) {
  console.error("usage: set-map-input.mts <noteSetId> <outDir>")
  process.exit(2)
}
const here = path.dirname(fileURLToPath(import.meta.url))
mkdirSync(out, { recursive: true })
const q = `select json_build_object('title', ns.title, 'pages', (select json_agg(json_build_object(
  'id', f.id, 'so', f.sort_order, 'cat', f.page_category, 'inst', f.assigned_instrument,
  'h', sr.result->'pageHeight', 'lines', sr.result->'rawLines') order by f.sort_order)
  from files f left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
  where f.note_set_id = ns.id and f.ignored_at is null and f.duplicate_of_id is null))
  from note_sets ns where ns.id = '${id}'`
const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", q], { encoding: "utf8", maxBuffer: 1 << 29 })
const body = csv.slice(csv.indexOf("\n") + 1).trim()
const data = JSON.parse(body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body)

// Seeded shuffle, so a re-run gives the same ids.
let seed = 20261215
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
const pages = [...data.pages]
for (let i = pages.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pages[i], pages[j]] = [pages[j], pages[i]] }

const key: Record<string, unknown> = {}
const blocks: string[] = []
pages.forEach((p: any, i: number) => {
  const pid = `P${String(i + 1).padStart(3, "0")}`
  const a = p.inst
  const voice = a ? `${a.name} ${a.voice ?? ""}${a.part ? `, part ${a.part}` : ""}${a.key ? ` in ${a.key}` : ""}` : "(none)"
  const h = Number(p.h) || 0
  const lines = (p.lines ?? [])
    .map((l: any) => ({ t: String(l.text ?? "").replace(/\s+/g, " ").trim(), y: Number(l.centerY) }))
    .filter((l: any) => l.t)
    // Data minimisation: a footer line with no digit is a name stamp or a slogan.
    .filter((l: any) => !(h > 0 && l.y / h >= 0.88 && !/\d/.test(l.t)))
    .sort((x: any, y: any) => x.y - y.y)
  const text = lines.slice(0, 45).map((l: any) => {
    const at = h > 0 ? Math.round((l.y / h) * 100) : -1
    return `  ${String(at).padStart(3)}% ${l.t.slice(0, 90)}`
  })
  blocks.push(`${pid} | type: ${p.cat ?? "unknown"} | voice: ${voice}\n${text.join("\n")}`)
  key[pid] = { fileId: p.id, so: p.so, cat: p.cat, voice, lines: lines.map((l: any) => l.t) }
})
const input = `SET TITLE: ${data.title}\nPAGES: ${pages.length} (shuffled; the ids say nothing about order)\nEach line: how far down the page it stands (0% top, 100% bottom), then the OCR text.\n\n${blocks.join("\n\n")}\n`
writeFileSync(path.join(out, "input.txt"), input)
writeFileSync(path.join(out, "key.json"), JSON.stringify(key))
console.log(id, data.title, "pages", pages.length, "chars", input.length)
