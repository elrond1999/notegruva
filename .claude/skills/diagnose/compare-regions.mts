/**
 * Prove a change to `detectMusicRegions` (core extract stage) on real prod
 * pages: runs HEAD's detector and the working tree's on each page's cleaned
 * image, rebuilds the page's `ocrText` from its stored `rawLines` with each
 * set of regions (the same filter chain as the extract stage), and reports
 * which pages' text changes. No OCR runs and nothing is written.
 *
 *   npx tsx .claude/skills/diagnose/compare-regions.mts <outDir> [perSet=8] [maxPages]
 *
 * Sample: every page whose header survives only in rawLines (empty ocrText,
 * a line of 7+ characters in the top 15%), plus `perSet` random pages per
 * note set. Images are downloaded one at a time and not kept (about 2.7 MB
 * each, 469 pages took about 6 minutes on 2026-11-17). Writes
 * <outDir>/regions.jsonl (one row per page: regions and the first lines of
 * both texts) and prints a summary. `storedMatchesHead` should be (nearly)
 * every page: it proves the rebuild matches what prod stored.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { importHeadAndNow, prodJson } from "./head-copy.mjs"
import { readBlob } from "./blob-read.mts"

type Extract = typeof import("../../../packages/core/src/pipeline/stages/extract-stage.js")
interface Line {
  text: string
  centerY: number
  height: number
}
interface Page {
  id: string
  ns: string
  url: string
  ph: number
  raw: Line[] | null
  ocr: string | null
  lost: boolean
}
type Region = { topFrac: number; bottomFrac: number }

const [outDir, perSetArg, maxArg] = process.argv.slice(2)
if (!outDir) {
  console.error("usage: compare-regions.mts <outDir> [perSet]")
  process.exit(1)
}
const perSet = Number(perSetArg ?? 8)
const maxPages = Number(maxArg ?? Infinity)
mkdirSync(outDir, { recursive: true })

const pages = prodJson<Page[]>(`
  with pages as (
    select f.id, f.note_set_id ns, f.cleaned_blob_url url, sr.result->'pageHeight' ph, sr.result->'rawLines' raw,
           sr.result->>'ocrText' ocr,
           (length(coalesce(sr.result->>'ocrText','')) = 0 and exists (
              select 1 from jsonb_array_elements(sr.result->'rawLines') l
              where (l->>'centerY')::float / nullif((sr.result->>'pageHeight')::float, 0) < 0.15
                and length(l->>'text') > 6)) lost,
           row_number() over (partition by f.note_set_id order by md5(f.id)) rn
    from files f join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
    where f.cleaned_blob_url is not null and (f.clean_analysis->>'isBlank') is distinct from 'true')
  select json_agg(json_build_object('id', id, 'ns', ns, 'url', url, 'ph', ph, 'raw', raw, 'ocr', ocr, 'lost', lost))
  from pages where lost or rn <= ${perSet}`)

const { head, now, cleanup } = await importHeadAndNow<Extract>("packages/core/src/pipeline/stages/extract-stage.ts")

/** The extract stage's filter chain, from rawLines and regions. */
function ocrFrom(raw: Line[], ph: number, regions: Region[]): string {
  const inRegion = (l: Line) => regions.some((r) => l.centerY / ph >= r.topFrac && l.centerY / ph <= r.bottomFrac)
  const outside = regions.length > 0 ? raw.filter((l) => !inRegion(l)) : raw
  const top = regions.length > 0 ? outside.filter((l) => l.centerY < ph / 2) : outside
  return now
    .truncateAtMusicAnnotations(now.filterMusicNoiseLines(top))
    .map((l) => l.text)
    .join("\n")
}
const fmt = (rs: Region[]) => rs.map((r) => `${r.topFrac.toFixed(2)}-${r.bottomFrac.toFixed(2)}`).join(" ")

const rows: string[] = []
const count = { pages: 0, storedMatchesHead: 0, lost: 0, lostRestored: 0, otherTextChanged: 0 }
try {
  for (const p of pages.slice(0, maxPages)) {
    if (!p.raw || !p.ph) continue
    const buf = await readBlob(p.url).catch(() => null)
    if (!buf) continue
    const [before, after] = await Promise.all([head.detectMusicRegions(buf), now.detectMusicRegions(buf)])
    const oldText = ocrFrom(p.raw, p.ph, before)
    const newText = ocrFrom(p.raw, p.ph, after)
    count.pages++
    if (oldText === (p.ocr ?? "")) count.storedMatchesHead++
    if (p.lost) {
      count.lost++
      if (newText) count.lostRestored++
    } else if (newText !== oldText) count.otherTextChanged++
    const head6 = (t: string) => t.split("\n").slice(0, 6).join(" | ")
    rows.push(
      JSON.stringify({ id: p.id, ns: p.ns, lost: p.lost, before: fmt(before), after: fmt(after), old: head6(oldText), new: head6(newText) }),
    )
    if (count.pages % 50 === 0) console.error(`${count.pages} pages`)
  }
} finally {
  cleanup()
}
writeFileSync(join(outDir, "regions.jsonl"), rows.join("\n") + "\n")
console.log(count)
