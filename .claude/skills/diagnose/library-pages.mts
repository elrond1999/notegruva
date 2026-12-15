/**
 * The part pages of every done set, with the OCR lines their order hints are
 * read from, for the library-wide page-order tools (`page-order-pairs.mts`,
 * `song-number-census.mts`). Read-only, through `prod-sql.sh`.
 *
 * `rereadHints` reads `bar` and `songs` again from the stored lines with this
 * checkout's parser: the hints a set gets from "Kjør på nytt → Analyse", with
 * no new OCR. `page` and `first` stay as stored.
 */
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { PageOrderHints } from "../../../apps/web/src/lib/page-order.ts"
import { barNumberHint } from "../../../packages/parser/src/footer.ts"
import { songNumbers } from "../../../packages/parser/src/movement.ts"

export interface LibraryPage {
  set: string
  title: string
  id: string
  so: number
  inst: { name?: string; voice?: number; part?: string; key?: string; clef?: string; pageIndex?: number } | null
  po: PageOrderHints | null
  rm: unknown
  h: number | null
  lines: [string, number][] | null
}

const here = path.dirname(fileURLToPath(import.meta.url))

export function loadLibraryPages(): LibraryPage[] {
  return loadPages("ns.pipeline_status = 'done'")
}

/** The part pages of one set, whatever its pipeline status. */
export function loadSetPages(noteSetId: string): LibraryPage[] {
  if (!/^[\w-]+$/.test(noteSetId)) throw new Error(`not a note set id: ${noteSetId}`)
  return loadPages(`f.note_set_id = '${noteSetId}'`)
}

function loadPages(where: string): LibraryPage[] {
  const query = `select coalesce(json_agg(json_build_object('set', f.note_set_id, 'title', ns.title, 'id', f.id, 'so', f.sort_order,
      'inst', f.assigned_instrument, 'po', f.clean_analysis->'pageOrder', 'rm', f.clean_analysis->'rehearsalMarks',
      'h', (sr.result->>'pageHeight')::numeric,
      'lines', (select json_agg(json_build_array(l->>'text', (l->>'centerY')::numeric)) from jsonb_array_elements(sr.result->'rawLines') l))), '[]'::json)
    from files f join note_sets ns on ns.id = f.note_set_id
    left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
    where f.page_category = 'instrument' and f.ignored_at is null and f.duplicate_of_id is null and ${where}`
  const csv = execFileSync(path.join(here, "prod-sql.sh"), ["--csv", query], { encoding: "utf8", maxBuffer: 1 << 30 })
  // One column, one row: a header line, then the JSON as a quoted CSV field.
  const body = csv.slice(csv.indexOf("\n") + 1).trim()
  return JSON.parse(body.startsWith('"') ? body.slice(1, -1).replace(/""/g, '"') : body) as LibraryPage[]
}

/** The stored hints with `bar` and `songs` read again by this checkout. */
export function rereadHints(r: LibraryPage): PageOrderHints {
  const lines = (r.lines ?? []).map(([text, centerY]) => ({ text, centerY }))
  const { bar: _bar, songs: _songs, ...rest } = r.po ?? {}
  const bar = barNumberHint(lines, r.h ?? 0)
  const songs = songNumbers(lines, r.h ?? 0)
  return { ...rest, ...(songs.length > 0 ? { songs } : {}), ...(bar !== undefined ? { bar } : {}) }
}

/** The page as the app's sort and the voice summary want it. */
export function asEntry(r: LibraryPage, hints: PageOrderHints | null = r.po) {
  return {
    id: r.id,
    sortOrder: r.so,
    assignedInstrument: r.inst,
    analysis: { pageOrder: hints ?? undefined, rehearsalMarks: r.rm ?? undefined },
  }
}

/** The part pages by voice (set, instrument, voice, part, key, clef), each in
 *  scan order. */
export function byVoice(rows: readonly LibraryPage[]): Map<string, LibraryPage[]> {
  const voices = new Map<string, LibraryPage[]>()
  for (const r of rows) {
    if (!r.inst) continue
    const a = r.inst
    const key = `${r.set}|${a.name}|${a.voice}|${a.part ?? ""}|${a.key ?? ""}|${a.clef ?? ""}`
    voices.set(key, [...(voices.get(key) ?? []), r])
  }
  for (const list of voices.values()) list.sort((a, b) => a.so - b.so || a.id.localeCompare(b.id))
  return voices
}

/** "flute v1 part 2 in C" for a voice key of `byVoice`. */
export function voiceName(r: LibraryPage): string {
  const a = r.inst ?? {}
  return `${a.name ?? "?"} v${a.voice ?? ""}${a.part ? ` part ${a.part}` : ""}${a.key ? ` in ${a.key}` : ""}`
}
