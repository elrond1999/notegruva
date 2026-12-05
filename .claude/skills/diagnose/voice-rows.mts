/**
 * Print the voice rows a note set's page shows, from production data.
 *
 *   cd apps/web && npx tsx ../../.claude/skills/diagnose/voice-rows.mts <noteSetId> [--all]
 *
 * Runs the app's own `computeVoiceValidationSummary` (the function behind the
 * voice table on /notesett/<id> and the stored `note_sets.voice_summary`) on
 * the set's stored expected instruments and its active pages (not ignored,
 * not a duplicate), so the output is what a signed-in member sees, without a
 * browser. Each row prints its label, where it comes from (overview /
 * overview-variant / scan-only), the overview text, and its pages as
 * `sort_order:p<pageIndex>[key/clef]`.
 *
 * `--all` also prints empty rows that the page hides (an overview row covered
 * by a sibling variant row). Default prints the rows the page lists.
 *
 * Reads through `prod-sql.sh` (read-only transaction), so it is allowed in
 * auto mode. Run from `apps/web` so tsx picks up the `@/` path alias. It
 * imports `@notegruva/parser` from its `dist/`: after a parser change run
 * `pnpm --filter @notegruva/parser build` first, or the rows reflect the old
 * parser. It reads the STORED labels: to see the effect of a parser change on
 * the labels themselves, re-analyze first (or use replay-analyze.mts).
 */
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"
import {
  computeVoiceValidationSummary,
  type ExpectedInstrument,
  type InstrumentRow,
} from "../../../apps/web/src/app/notesett/[id]/_components/voice-validation-summary.ts"
import type { AssignedInstrument, PageEntry } from "../../../apps/web/src/app/_components/types.ts"
import { dropMergedVoices, readMergedVoices } from "../../../apps/web/src/lib/voice-names.ts"

const args = process.argv.slice(2)
const showAll = args.includes("--all")
const noteSetId = args.find((a) => !a.startsWith("--"))
if (!noteSetId || !/^[\w-]+$/.test(noteSetId)) {
  console.error("usage: voice-rows.mts <noteSetId> [--all]")
  process.exit(2)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const query = `select json_build_object(
  'title', ns.title,
  'expected', ns.expected_instruments,
  'merged', ns.merged_voices,
  'pages', coalesce((select json_agg(json_build_object(
      'id', f.id, 'name', f.original_name, 'sortOrder', f.sort_order,
      'pageCategory', f.page_category, 'assignedInstrument', f.assigned_instrument,
      'analysis', f.clean_analysis) order by f.sort_order)
    from files f where f.note_set_id = ns.id and f.ignored_at is null and f.duplicate_of_id is null), '[]'::json)
) from note_sets ns where ns.id = '${noteSetId}'`

const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", query], {
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
})
// One column, one row: a header line, then the JSON as a quoted CSV field.
const body = csv.slice(csv.indexOf("\n") + 1).trim()
if (!body) {
  console.error(`no note set ${noteSetId}`)
  process.exit(1)
}
const json = body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body

interface Row {
  title: string
  expected: ExpectedInstrument[] | null
  merged: unknown
  pages: Array<{
    id: string
    name: string
    sortOrder: number | null
    pageCategory: PageEntry["pageCategory"]
    assignedInstrument: AssignedInstrument | null
    analysis: PageEntry["analysis"] | null
  }>
}
const data = JSON.parse(json) as Row

const pages: PageEntry[] = data.pages.map((p) => ({
  id: p.id,
  name: p.name,
  jobId: "",
  cleanStatus: "done",
  activeStage: null,
  sortOrder: p.sortOrder ?? 0,
  pageCategory: p.pageCategory,
  assignedInstrument: p.assignedInstrument ?? null,
  analysis: p.analysis ?? undefined,
}))

const expected = dropMergedVoices(
  Array.isArray(data.expected) ? data.expected : null,
  readMergedVoices(data.merged),
)
const summary = computeVoiceValidationSummary(expected, pages)

function pageTag(p: PageEntry): string {
  const a = p.assignedInstrument
  const qual = [a?.key, a?.clef].filter(Boolean).join("/")
  return `${p.sortOrder}:p${a?.pageIndex ?? 1}${qual ? `[${qual}]` : ""}`
}

function flags(r: InstrumentRow): string {
  const out: string[] = []
  if (r.isMissing) out.push("MANGLER")
  if (r.isOptional) out.push("valgfri")
  if (r.isStructurallyShort) out.push("kort")
  if (r.missingRehearsalLetters && r.missingRehearsalLetters.length > 0) {
    out.push(`mangler øvingsbokstav ${r.missingRehearsalLetters.join("")}`)
  }
  return out.length ? `  {${out.join(", ")}}` : ""
}

console.log(`${data.title} (${noteSetId})`)
console.log(
  `${summary.foundCount}/${summary.totalCount} voices found, overview: ${summary.hasOverview}, ` +
    `${pages.length} active pages`,
)
const listed = new Set(summary.orderedRows.map((r) => r.key))
for (const section of summary.sections) {
  const rows = section.rows.filter((r) => showAll || listed.has(r.key))
  if (rows.length === 0) continue
  console.log(`\n== ${section.displayName}`)
  for (const r of rows) {
    const raw = r.raw ? `  "${r.raw}"` : ""
    const hidden = listed.has(r.key) ? "" : "  (hidden)"
    console.log(`  ${r.label.padEnd(22)} ${r.source.padEnd(16)} ${r.pages.map(pageTag).join(" ") || "-"}${raw}${flags(r)}${hidden}`)
  }
}
const unlabeled = pages.filter((p) => p.pageCategory === "instrument" && !p.assignedInstrument)
if (unlabeled.length > 0) console.log(`\ninstrument pages with no label: ${unlabeled.map((p) => p.sortOrder).join(" ")}`)
