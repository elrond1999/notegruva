/**
 * Which scan of a page is cut, from OCR alone: for each duplicate cluster of a
 * note set (a primary and its `duplicate_of_id` twins as stored), how many
 * letters each twin shows more than the primary, head to head, with core's
 * `lettersGained` on the header and footer lines (`edgeLines`). This is the
 * rule both dedupe steps use (docs/spec.md *Clipped copies lose canonical*):
 * letters cut inside a word at the start or end of a line ("hlights from
 * Grease" vs "Highlights from Grease", "PAUL MURTH" vs "PAUL MURTHA").
 * Positive means the twin is more whole than the primary. Reads core's
 * `dist/`: build core first.
 *
 *   npx tsx .claude/skills/diagnose/twin-clip.mts <noteSetId>
 *
 * Prints per cluster: the current primary, the twin this rule would pick, the
 * twin a member approved (`page_approved_at`, their manual pick), and each
 * twin's gain over the primary with its source file. Use it to see whether a set has a cut copy
 * that `scan_cut` missed (a cut photocopy lying inside an A3 frame never
 * touches the frame edge), and to test a primary-choice rule against what
 * members picked. Read-only.
 *
 * Found 2026-12-14 on "Highlights From GREASE": the rule made 5 of the 9
 * member picks; on the other 4 the cut copy lost 0 to 3 letters, under the
 * margin.
 *
 * Needs DATABASE_URL, from the environment or apps/web/.env.local.
 */
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { runPsql } from "./psql-env.mjs"
import { CLIPPED_MARGIN, edgeLines, lettersGained } from "../../../packages/core/dist/pipeline/clipped-copy.js"

const noteSetId = process.argv[2]
if (!noteSetId || !/^[\w-]+$/.test(noteSetId)) {
  console.error("usage: twin-clip.mts <noteSetId>")
  process.exit(2)
}
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..")
function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const line = readFileSync(join(repoRoot, "apps/web/.env.local"), "utf8")
    .split("\n")
    .find((l) => l.startsWith("DATABASE_URL="))
  if (!line) throw new Error("DATABASE_URL not found in apps/web/.env.local")
  return line.slice("DATABASE_URL=".length).replace(/^"|"$/g, "").trim()
}

interface Row {
  id: string
  grp: string
  name: string
  approved: boolean
  pageHeight: number | null
  lines: { text: string; centerY?: number }[]
}
const out = runPsql(
  databaseUrl(),
  `select coalesce(json_agg(json_build_object('id', f.id, 'grp', coalesce(f.duplicate_of_id, f.id),
     'name', f.original_name, 'approved', f.page_approved_at is not null,
     'pageHeight', (sr.result->>'pageHeight')::float,
     'lines', coalesce(sr.result->'rawLines', '[]'::jsonb))), '[]')
   from files f join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
   where f.note_set_id = '${noteSetId}' and coalesce(f.clean_analysis->>'isBlank', 'false') = 'false'`,
)
const rows = JSON.parse(out) as Row[]

const groups = new Map<string, Row[]>()
for (const r of rows) groups.set(r.grp, [...(groups.get(r.grp) ?? []), r])
for (const [grp, members] of groups) {
  if (members.length < 2) continue
  const text = (m: Row) => ({ id: m.id, lines: edgeLines(m.lines, m.pageHeight ?? undefined) })
  const primary = members.find((m) => m.id === grp)!
  const gain = new Map(members.map((m) => [m.id, m === primary ? 0 : lettersGained(text(primary), text(m))]))
  const top = members.reduce((a, b) => (gain.get(b.id)! > gain.get(a.id)! ? b : a))
  const best = gain.get(top.id)! >= CLIPPED_MARGIN ? top : primary
  const approved = members.filter((m) => m.approved).map((m) => m.id)
  console.log(`== primary ${grp}  rule picks ${best.id}  approved ${approved.join(",") || "-"}`)
  for (const m of members) console.log(`   ${String(gain.get(m.id)).padStart(4)}  ${m.id}  ${m.name}`)
}
