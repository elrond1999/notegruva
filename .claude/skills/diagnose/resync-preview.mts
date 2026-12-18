/**
 * What would the question before a re-sync say for a set? Read-only.
 *
 *   npx tsx --tsconfig apps/web/tsconfig.json .claude/skills/diagnose/resync-preview.mts "<set title>" [--all]
 *
 * It plans the upload the way the check before a sync does (`planNotefils`,
 * `choosePages`, `diffNotefils`, `summarizeChanges`) against the set's record
 * (`note_sets.external_parts`), and prints the lines the director would read:
 * which voices are replaced and what changed in each (`whyChanged`), the new
 * voices, and what is left alone. It opens no portal and writes nothing.
 *
 * The plan needs the hash of every cleaned page, so each page is read from
 * storage into memory and hashed. Its bytes are never decoded or written to
 * disk: no page is opened.
 *
 * Voices are printed by their part key ("clarinet Bb 2"): the band's own
 * names come from the portal's voice list, which this does not read.
 * `--all` plans every page (the menu's "Last opp alle stemmer"); the default
 * is the approved pages only, as the main button sends.
 */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import path from "node:path"
import {
  choosePages,
  diffNotefils,
  planNotefils,
  readExternalParts,
  summarizeChanges,
} from "../../../apps/web/src/lib/external/styreportalen/notefil-plan.ts"
import { readVoiceNames } from "../../../apps/web/src/lib/voice-names.ts"
import {
  addedLine,
  joinNames,
  replacedLines,
  resyncCountLine,
  sentLine,
} from "../../../apps/web/src/app/_components/sync-changes-text.ts"
import { readBlob } from "./blob-read.mts"

const args = process.argv.slice(2)
const title = args.find((a) => !a.startsWith("--"))
if (!title) {
  console.error('usage: resync-preview.mts "<set title>" [--all]')
  process.exit(2)
}
const pages = args.includes("--all") ? "all" : "approved"

const here = path.dirname(fileURLToPath(import.meta.url))
const query = `select coalesce(json_agg(s), '[]'::json) from (
  select ns.title, ns.external_parts as parts, ns.voice_names as voice_names,
         (select coalesce(json_agg(json_build_object(
            'id', f.id, 'sortOrder', f.sort_order, 'pageCategory', f.page_category,
            'assignedInstrument', f.assigned_instrument, 'analysis', f.clean_analysis,
            'url', f.cleaned_blob_url, 'approved', f.page_approved_at is not null
          ) order by f.sort_order, f.created_at), '[]'::json)
          from files f
          where f.note_set_id = ns.id and f.duplicate_of_id is null and f.ignored_at is null
            and f.cleaned_blob_url is not null and f.page_category in ('cover','score','instrument')) as pages
  from note_sets ns
  where lower(ns.title) = lower('${title.replace(/'/g, "''")}') and ns.external_id is not null
    and ns.pipeline_status = 'done') s`
const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", query], {
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
})
// One column, one row: a header line, then the JSON as a quoted CSV field.
const body = csv.slice(csv.indexOf("\n") + 1).trim()
const json = body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body

interface Row {
  id: string
  sortOrder: number
  pageCategory: "cover" | "score" | "instrument"
  assignedInstrument: unknown
  analysis: unknown
  url: string
  approved: boolean
}
const sets = JSON.parse(json) as Array<{ title: string; parts: unknown; voice_names: unknown; pages: Row[] }>
if (sets.length !== 1) {
  console.error(`${sets.length} uploaded sets have the title "${title}" (need exactly one)`)
  process.exit(1)
}
const [set] = sets

/** sha256 of each page's cleaned bytes, a few at a time. */
async function hashes(rows: Row[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < rows.length; i += 8) {
    await Promise.all(
      rows.slice(i, i + 8).map(async (row) => {
        out.set(row.id, createHash("sha256").update(await readBlob(row.url)).digest("hex"))
      }),
    )
  }
  return out
}

const hashOf = await hashes(set.pages)
const files = set.pages.map((row) => ({
  fileId: row.id,
  pageCategory: row.pageCategory,
  assignedInstrument: row.assignedInstrument as never,
  sortOrder: row.sortOrder,
  contentHash: hashOf.get(row.id) ?? "",
  approved: row.approved,
  analysis: row.analysis as never,
}))
const parts = readExternalParts(set.parts)
const { send, held, trimmed } = choosePages(planNotefils(files, readVoiceNames(set.voice_names)), pages, parts)
const changes = summarizeChanges(diffNotefils(send, parts), held, trimmed, parts)

console.log(`${set.title}: ${set.pages.length} pages read, ${parts.length} parts on record, pages: ${pages}`)
if (changes.held.length > 0) console.log(`held back: ${changes.held.join(", ")}`)
const replaced = replacedLines(changes) ?? []
if (replaced.length > 0) {
  console.log("Dette erstattes i Styreportalen:")
  for (const line of replaced) console.log(`  ${joinNames(line.names)}: ${line.reason}.`)
}
const added = addedLine(changes)
if (added) console.log(added)
const sent = changes.added.length + changes.changed.length
console.log(sent > 0 && replaced.length + changes.added.length > 0 ? resyncCountLine(changes) : sentLine(changes, sent, false))
