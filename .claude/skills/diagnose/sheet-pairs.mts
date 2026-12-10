/**
 * Do the two sides of a scanned sheet hold the same part? Read-only, over every
 * stored scan. A sheet is PDF pages (1,2), (3,4) ... of one source file; the
 * front is the side that prints the set's title. From the repo root:
 *
 *   npx tsx .claude/skills/diagnose/sheet-pairs.mts             every file that follows the pattern, and the totals
 *   npx tsx .claude/skills/diagnose/sheet-pairs.mts --set <id>  each sheet of one set's files
 *
 * A part is the latest analysis' own, else the one stored on the page (a person's
 * choice). A hidden copy with neither shows as "hidden".
 * Titles are matched loosely on the first OCR lines, so read it as a
 * measurement, not as the rule's own answer. The set id is never printed.
 */
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"

interface Page {
  id: string
  ns: string
  title: string
  src: string
  pg: number
  day: string
  cut: boolean
  lines: string[]
  /** "cover" for anything that is no part page, null when no part was read. */
  part: string | null
}

const at = process.argv.indexOf("--set")
const setId = at === -1 ? null : process.argv[at + 1]
if (at !== -1 && !/^[\w-]{21}$/.test(setId ?? "")) throw new Error("--set needs a note set id")

/** One JSON value per row: base64 keeps OCR text away from CSV quoting. */
function query<T>(select: string): T[] {
  const sql = `select translate(encode(convert_to(row_to_json(q)::text, 'UTF8'), 'base64'), chr(10), '') from (${select}) q`
  const out = execFileSync(resolve(import.meta.dirname, "prod-sql.sh"), ["--csv", sql], {
    encoding: "utf8",
    maxBuffer: 1 << 30,
  })
  return out.trim().split("\n").slice(1).map((l) => JSON.parse(Buffer.from(l, "base64").toString("utf8")) as T)
}

const sets = setId ? `and f.source_id in (select source_id from files where note_set_id = '${setId}')` : ""
const pages: Page[] = []
// In eight parts: all OCR lines in one statement runs into the time limit.
for (let part = 0; part < 8; part++) {
  pages.push(
    ...query<Page>(`
      select f.id, f.note_set_id ns, coalesce(n.title, '') title, f.source_id src, f.source_page_number pg,
        f.created_at::date::text as day, f.original_name like '%(del %' cut,
        coalesce((select json_agg(l->>'text' order by o) from jsonb_array_elements(x.result->'rawLines') with ordinality t(l, o) where o <= 9), '[]') lines,
        case when p->>'pageType' in ('cover', 'overview', 'score') then 'cover'
          when coalesce(p->>'instrument', '') = '' and f.assigned_instrument->>'name' is not null
            then (f.assigned_instrument->>'name') || ' ' || coalesce(f.assigned_instrument->>'voice', '')
          when p is null then 'hidden'
          when coalesce(p->>'instrument', '') = '' then null
          else (p->>'instrument') || ' ' || coalesce(p->>'voice', '') end part
      from files f join note_sets n on n.id = f.note_set_id
      left join lateral (select result from stage_runs where file_id = f.id and stage = 'extract' order by created_at desc limit 1) x on true
      left join lateral (select result from stage_runs where note_set_id = f.note_set_id and stage = 'analyze' and result is not null order by created_at desc limit 1) a on true
      left join lateral (select e p from jsonb_array_elements(a.result->'pages') e where e->>'fileId' = f.id limit 1) pp on true
      where f.source_id is not null and f.source_page_number is not null and f.status = 'done' ${sets}
        and abs(hashtext(f.id)) % 8 = ${part}`),
  )
}

const plain = (s: string) =>
  s.toLowerCase().replaceAll("ø", "o").normalize("NFKD").replace(/[^a-z0-9]/g, "")
const hasTitle = (p: Page) => {
  const title = plain(p.title).slice(0, 10)
  return title.length >= 3 && p.lines.some((l) => plain(l).includes(title))
}

const files = new Map<string, Map<number, Page[]>>()
for (const p of pages) {
  const file = files.get(p.src) ?? new Map<number, Page[]>()
  file.set(p.pg, [...(file.get(p.pg) ?? []), p])
  files.set(p.src, file)
}

type Kind = "both" | "neither" | "cover" | "same" | "different" | "back has no part" | "front has no part" | "hidden"
const total = { same: 0, different: 0 }
const good = new Map<Kind, number>()
for (const [src, file] of files) {
  const sheets: Array<{ kind: Kind; text: string }> = []
  for (const pg of [...file.keys()].filter((n) => n % 2 === 1).sort((a, b) => a - b)) {
    const [a, ...restA] = file.get(pg) ?? []
    const [b, ...restB] = file.get(pg + 1) ?? []
    if (!a || !b || restA.length || restB.length || a.cut || b.cut || a.ns !== b.ns) continue
    const named = (p: Page) => p.part !== null && p.part !== "hidden" && p.part !== "cover"
    if (named(a) && named(b)) total[a.part === b.part ? "same" : "different"]++
    const [ta, tb] = [hasTitle(a), hasTitle(b)]
    const [front, back] = ta ? [a, b] : [b, a]
    const kind: Kind =
      a.part === "cover" || b.part === "cover" ? "cover"
      : ta && tb ? "both"
      : !ta && !tb ? "neither"
      : back.part === null ? "back has no part"
      : back.part === "hidden" || front.part === "hidden" ? "hidden"
      : front.part === null ? "front has no part"
      : front.part === back.part ? "same"
      : "different"
    const show = (p: Page, t: boolean) => `${p.pg}${t ? " [title]" : ""} ${p.part ?? "no part"}`
    sheets.push({ kind, text: `${show(a, ta)} | ${show(b, tb)}` })
  }
  const count = (k: Kind) => sheets.filter((s) => s.kind === k).length
  const oneTitled = sheets.length - count("both") - count("neither") - count("cover")
  const follows = oneTitled >= 3 && !count("both") && !count("neither") && !count("different")
  const any = [...file.values()][0][0]
  const kinds = [...new Set(sheets.map((s) => s.kind))].map((k) => `${k} ${count(k)}`).join(", ")
  if (follows) for (const s of sheets) good.set(s.kind, (good.get(s.kind) ?? 0) + 1)
  if (follows || setId) console.log(`${src.slice(0, 5)} ${any.day} ${any.title}: ${kinds || "no whole sheet"}${follows ? "  <- one titled side on every sheet" : ""}`)
  if (setId) for (const s of sheets) console.log(`   ${s.text}   (${s.kind})`)
}
console.log(`\nAny sheet with a part on both sides: same ${total.same}, different ${total.different}`)
console.log(`In files with one titled side on every sheet: ${[...good].map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`)
