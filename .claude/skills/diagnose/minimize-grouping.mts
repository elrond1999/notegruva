/**
 * Shrink a real batch to the few pages that make a song lose its title in
 * `groupPages` (delta debugging). Input is a file saved with
 * `apps/web/scripts/replay-batch-grouping.mts <batchId> --save <file>`.
 *
 *   npx tsx .claude/skills/diagnose/minimize-grouping.mts <saved.json> <docIndex> "<title regex>"
 *
 * The song's pages are the ones whose parsed title matches the regex; they
 * are always kept (at least two). Every other page of document <docIndex> is
 * dropped while the song's group still comes out with no title, then each
 * remaining page's fingerprints, arrangers, credit and page type are stripped
 * where that changes nothing. What is left is the smallest page list that
 * still shows the bug: turn it into a `probe-parser.mts group` line or a unit
 * test. Reads core from source, so an edit to group-pages.ts shows at once.
 */
import { readFileSync } from "node:fs"
import { groupPages, type PageEvidence } from "../../../packages/core/src/pipeline/group-pages.js"

const [file, docArg, pattern] = process.argv.slice(2)
if (!file || !docArg || !pattern) {
  console.error('usage: minimize-grouping.mts <saved.json> <docIndex> "<title regex>"')
  process.exit(2)
}
const saved = JSON.parse(readFileSync(file, "utf8")) as { evidence: { pages: PageEvidence[] }[] }
const pages = saved.evidence[Number(docArg)].pages
const re = new RegExp(pattern, "i")
const isSong = (p: PageEvidence) => re.test(p.title)
const at = (p: PageEvidence) => pages.findIndex((q) => q.id === p.id)

function songTitle(ps: PageEvidence[]): string | null | "n/a" {
  const first = ps.find(isSong)
  if (!first || ps.filter(isSong).length < 2) return "n/a"
  const groups = groupPages([{ id: "d", earlier: false, pages: ps }], { titleHint: null })
  return groups.find((g) => g.pageIds.includes(first.id))?.title ?? null
}

console.log(`${pages.filter(isSong).length} song pages; whole document gives title:`, songTitle(pages))
if (songTitle(pages) !== null) process.exit(0)

let keep = [...pages]
for (let changed = true; changed; ) {
  changed = false
  for (let i = 0; i < keep.length; i++) {
    if (isSong(keep[i])) continue
    const trial = keep.filter((_, j) => j !== i)
    if (songTitle(trial) === null) {
      keep = trial
      changed = true
      i--
    }
  }
}
const strips: [string, (p: PageEvidence) => PageEvidence][] = [
  ["fingerprints", (p) => ({ ...p, fingerprints: [] })],
  ["arrangers", (p) => ({ ...p, arrangers: [] })],
  ["credit", (p) => ({ ...p, credited: false })],
  ["page type", (p) => ({ ...p, pageType: "instrument" })],
]
for (const [, strip] of strips)
  for (let i = 0; i < keep.length; i++) {
    const trial = keep.map((p, j) => (j === i ? strip(p) : p))
    if (songTitle(trial) === null) keep = trial
  }

console.log(`\nsmallest page list that still loses the title (${keep.length} pages):`)
for (const p of keep)
  console.log(at(p), p.pageType ?? "-", p.credited ? "*" : " ", JSON.stringify(p.title).slice(0, 60), p.arrangers.join("; "), p.fingerprints.join(","))
console.log("\ngroups:")
for (const g of groupPages([{ id: "d", earlier: false, pages: keep }], { titleHint: null }))
  console.log(" ", JSON.stringify(g.title), g.unsure ?? "", g.pageIds.map((id) => pages.findIndex((p) => p.id === id)).join(","))
