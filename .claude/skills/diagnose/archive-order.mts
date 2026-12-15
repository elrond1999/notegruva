/**
 * Which voice files in the archive (Styreportalen) hold their pages in another
 * order than the set's page shows?
 *
 *   npx tsx --tsconfig apps/web/tsconfig.json .claude/skills/diagnose/archive-order.mts [--titles] [--voices] [--uploaded-before <ISO date>]
 *
 * `--voices` also names, under each set, the voices whose file is replaced at
 * the next upload: the page count, where the pages of the file in the archive
 * (scan order) stand in the shown order ("1 3 2": pages 2 and 3 change place),
 * and what each page reads, in shown order. It answers "which voice does the
 * question before a re-sync mean?". It works per file, so it also shows a file
 * that spans two rows of the voice table, which `page-order.mts` (per row) does
 * not.
 *
 * For every done set it takes the parts the upload would send (the app's own
 * `planNotefils`, so the part keys are the ones in `note_sets.external_parts`)
 * and compares, per voice, scan order (`files.sort_order`) with shown order
 * (the app's own `sortPagesInPart`). It prints:
 *
 * - sets in the archive and sets not uploaded: voices, voices with two pages
 *   or more, and how many differ;
 * - for the voices that have a file of ours in the archive (a record that is
 *   not `kept`): how many differ, per set, and why (printed page numbers out
 *   of order, a numbered page before the unnumbered first page, or only the
 *   weaker hints);
 * - on pairs of pages that both print a page number: how often scan order is
 *   right, and how often the rules below the page number are right alone;
 * - whether the upload follows the app: on how many voices the plan's order
 *   is the shown order (`sortPagesInPart` on the file's pages), and on how
 *   many it is the order of the voice table itself (the app's own
 *   `computeVoiceValidationSummary`, so rows are grouped as the set's page
 *   groups them). The second is the stronger check: a file that spans two
 *   table rows (a clef read on one page only) can differ there.
 *
 * Until the upload sorted by shown order (docs/changes, `archive-page-order`)
 * every file went up in scan order, so "differs" meant "the archive file is
 * not what the app shows". Which of the two is right is another question: a
 * song book scanned in the right order and shown sorted by tempo differs too
 * (`page-order.mts <noteSetId>` shows a set's cells). After that change, pass `--uploaded-before <the deploy date>` to count only
 * the files that went up before it.
 *
 * Set titles are printed only with `--titles` (keep ids and, in a public
 * place, think before pasting titles). Read-only: one select through
 * `prod-sql.sh`. The `--tsconfig` flag is needed because `notefil-plan.ts`
 * imports with the web app's `@/` alias.
 */
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { planNotefils, readExternalParts } from "../../../apps/web/src/lib/external/styreportalen/notefil-plan.ts"
import { sortPagesInPart } from "../../../apps/web/src/lib/page-order.ts"
import { computeVoiceValidationSummary } from "../../../apps/web/src/app/notesett/[id]/_components/voice-validation-summary.ts"

const args = process.argv.slice(2)
const showVoices = args.includes("--voices")
const showTitles = showVoices || args.includes("--titles")
const beforeArg = args.indexOf("--uploaded-before")
const uploadedBefore = beforeArg >= 0 ? Date.parse(args[beforeArg + 1] ?? "") : null
if (uploadedBefore !== null && Number.isNaN(uploadedBefore)) {
  console.error("usage: archive-order.mts [--titles] [--voices] [--uploaded-before <ISO date>]")
  process.exit(2)
}

const here = path.dirname(fileURLToPath(import.meta.url))
// Every shown page, in scan order: the voice table is built from all of them.
// `sendable` marks the ones `selectIngestFileRows` picks for the upload.
const query = `select coalesce(json_agg(s), '[]'::json) from (
  select ns.title, ns.external_id is not null as has_entry, ns.external_parts as parts,
         ns.expected_instruments as expected,
         (select coalesce(json_agg(json_build_object(
            'id', f.id, 'sortOrder', f.sort_order,
            'pageCategory', f.page_category, 'assignedInstrument', f.assigned_instrument,
            'analysis', f.clean_analysis,
            'sendable', f.cleaned_blob_url is not null and f.page_category in ('cover','score','instrument')
          ) order by f.sort_order, f.created_at), '[]'::json)
          from files f
          where f.note_set_id = ns.id and f.duplicate_of_id is null and f.ignored_at is null) as pages
  from note_sets ns where ns.pipeline_status = 'done') s`

const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", query], {
  encoding: "utf8",
  maxBuffer: 1024 * 1024 * 1024,
})
// One column, one row: a header line, then the JSON as a quoted CSV field.
const body = csv.slice(csv.indexOf("\n") + 1).trim()
const json = body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body

interface Page {
  id: string
  sortOrder: number
  pageCategory: "cover" | "overview" | "score" | "instrument" | null
  sendable: boolean
  assignedInstrument: { pageIndex?: number } | null
  analysis: { pageOrder?: { page?: number } | null; rehearsalMarks?: unknown } | null
}
interface SetRow {
  title: string | null
  has_entry: boolean
  parts: unknown
  expected: unknown
  pages: Page[]
}
const sets = JSON.parse(json) as SetRow[]

const printed = (p: Page): number | undefined => p.assignedInstrument?.pageIndex ?? p.analysis?.pageOrder?.page
/** The page with its printed page number taken away: what the weaker rules see. */
const unnumbered = (p: Page): Page => ({
  ...p,
  assignedInstrument: p.assignedInstrument ? { ...p.assignedInstrument, pageIndex: undefined } : null,
  analysis: p.analysis ? { ...p.analysis, pageOrder: { ...(p.analysis.pageOrder ?? {}), page: undefined } } : null,
})
// The app's types want a full PageEntry; the sort reads only these fields.
const shownOrder = (pages: Page[]): Page[] => sortPagesInPart(pages as never[]) as Page[]
const idsOf = (pages: Page[]): string => pages.map((p) => p.id).join(",")

interface Tally {
  sets: number
  voices: number
  multi: number
  differ: number
}
const inArchive: Tally = { sets: 0, voices: 0, multi: 0, differ: 0 }
const notUploaded: Tally = { sets: 0, voices: 0, multi: 0, differ: 0 }
const perSet: Array<{ title: string; voices: number; lines: string[] }> = []
/** What the order rules read on a page: printed number, first-page sign, bar number, song number. */
const readOn = (p: Page): string => {
  const hints = (p.analysis?.pageOrder ?? {}) as { first?: boolean; bar?: number; songs?: number[] }
  const number = printed(p)
  return (
    [
      number !== undefined ? `p${number}` : null,
      hints.first ? "first" : null,
      hints.bar !== undefined ? `bar ${hints.bar}` : null,
      hints.songs?.length ? `song ${Math.min(...hints.songs)}` : null,
    ]
      .filter(Boolean)
      .join(" ") || "nothing"
  )
}
const why = { numbers: 0, firstPageLate: 0, weakOnly: 0 }
const pairs = { known: 0, scanRight: 0, weakRight: 0 }
const plan = { voices: 0, asShown: 0, asTable: 0 }
const offTable: string[] = []

for (const set of sets) {
  const ours = new Map(
    readExternalParts(set.parts)
      .filter((p) => !p.kept && (uploadedBefore === null || Date.parse(p.uploadedAt) < uploadedBefore))
      .map((p) => [p.key, p]),
  )
  const uploaded = set.has_entry && ours.size > 0
  const tally = uploaded ? inArchive : notUploaded
  tally.sets++

  const files = set.pages.flatMap((p) =>
    p.sendable && (p.pageCategory === "cover" || p.pageCategory === "score" || p.pageCategory === "instrument")
      ? [{ ...p, pageCategory: p.pageCategory, fileId: p.id, contentHash: "" }]
      : [],
  )
  // Where each page stands in the voice table, rows top to bottom.
  const table = computeVoiceValidationSummary((set.expected as never) ?? null, set.pages as never[])
  const tablePlace = new Map<string, number>()
  for (const row of table.sections.flatMap((s) => s.rows))
    for (const p of row.pages) if (!tablePlace.has(p.id)) tablePlace.set(p.id, tablePlace.size)
  let replaced = 0
  const lines: string[] = []
  for (const part of planNotefils(files)) {
    if (part.key === "score") continue
    tally.voices++
    if (part.files.length < 2) continue
    tally.multi++
    // Sorted here, so the answer does not depend on which order the plan uses.
    const scan: Page[] = [...part.files].sort((a, b) => a.sortOrder - b.sortOrder)
    const shown = shownOrder(scan)
    const differs = idsOf(shown) !== idsOf(scan)
    if (differs) tally.differ++
    plan.voices++
    if (idsOf(part.files) === idsOf(shown)) plan.asShown++
    const places = part.files.map((f) => tablePlace.get(f.id) ?? -1)
    if (places.every((n, k) => n >= 0 && (k === 0 || places[k - 1] < n))) plan.asTable++
    else offTable.push(`${set.title ?? "(no title)"} | ${part.key}`)

    if (uploaded) {
      const weak = new Map(shownOrder(scan.map(unnumbered)).map((p, i) => [p.id, i]))
      for (let i = 0; i < scan.length; i++)
        for (let j = i + 1; j < scan.length; j++) {
          const a = printed(scan[i])
          const b = printed(scan[j])
          if (a === undefined || b === undefined || a === b) continue
          pairs.known++
          if (a < b) pairs.scanRight++
          if (a < b === (weak.get(scan[i].id) ?? 0) < (weak.get(scan[j].id) ?? 0)) pairs.weakRight++
        }
    }

    if (!differs || !ours.has(part.key)) continue
    replaced++
    let numbersOutOfOrder = false
    let firstPageLate = false
    for (let i = 0; i < scan.length; i++)
      for (let j = i + 1; j < scan.length; j++) {
        const a = printed(scan[i])
        const b = printed(scan[j])
        if (a !== undefined && b !== undefined && a > b) numbersOutOfOrder = true
        if (a !== undefined && a >= 2 && b === undefined) firstPageLate = true
      }
    if (numbersOutOfOrder) why.numbers++
    else if (firstPageLate) why.firstPageLate++
    else why.weakOnly++
    const fileOrder = scan.map((p) => shown.findIndex((s) => s.id === p.id) + 1).join(" ")
    const reason = numbersOutOfOrder ? "page numbers" : firstPageLate ? "first page late" : "weaker hints"
    lines.push(`${part.key} (${scan.length} pages, ${reason}): the file has ${fileOrder}; shown: ${shown.map(readOn).join(" | ")}`)
  }
  if (replaced > 0) perSet.push({ title: set.title ?? "(no title)", voices: replaced, lines })
}

const percent = (n: number, of: number): string => (of === 0 ? "-" : `${Math.round((100 * n) / of)} %`)
console.log(`${sets.length} done sets`)
for (const [name, t] of [["in the archive", inArchive], ["not uploaded", notUploaded]] as const) {
  console.log(`${name}: ${t.sets} sets, ${t.voices} voices, ${t.multi} with 2+ pages, ${t.differ} shown in another order than scanned`)
}
const total = perSet.reduce((sum, s) => sum + s.voices, 0)
console.log(`\nvoices with a file of ours in the archive whose shown order differs from scan order: ${total} in ${perSet.length} sets`)
console.log(`  printed page numbers out of order in scan order: ${why.numbers}`)
console.log(`  a page numbered 2+ before a page with no number: ${why.firstPageLate}`)
console.log(`  weaker hints only (first-page sign, bar numbers, rehearsal letters): ${why.weakOnly}`)
perSet.sort((a, b) => b.voices - a.voices)
perSet.forEach((s, i) => {
  console.log(`  ${String(s.voices).padStart(3)}  ${showTitles ? s.title : `set ${i + 1} (--titles names it)`}`)
  if (showVoices) s.lines.forEach((line) => console.log(`         ${line}`))
})
console.log(
  `\nthe upload plan has the shown order on ${plan.asShown} of ${plan.voices} voices with 2+ pages, and the voice table's order on ${plan.asTable}`,
)
if (showTitles) offTable.forEach((line) => console.log(`  not the table's order: ${line}`))
console.log(
  `\npairs of pages that both print a page number, in uploaded sets: ${pairs.known}; scan order right ${pairs.scanRight} (${percent(pairs.scanRight, pairs.known)}); rules below the page number right ${pairs.weakRight} (${percent(pairs.weakRight, pairs.known)})`,
)
