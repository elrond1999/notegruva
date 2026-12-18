/**
 * Before and after of a change to `groupPages`, over real batches, with no
 * database: run the old and the new code on batches saved by
 * `replay-batch-grouping.mts --save` and print what moved.
 *
 *   # once per batch (reads prod; the file holds page titles read by OCR,
 *   # so keep the directory in the scratchpad)
 *   cd apps/web && npx tsx --env-file=.env.local scripts/replay-batch-grouping.mts --save <dir>/<batchId>.json <batchId>
 *   # the code to compare against
 *   git show origin/main:packages/core/src/pipeline/group-pages.ts > <dir>/old-group-pages.ts
 *   # a scratch dir outside the repo: let the old copy load as a module and find its imports
 *   echo '{"type":"module"}' > <dir>/package.json && ln -s $PWD/packages/core/node_modules <dir>/node_modules
 *   # optional, titles of the note sets the pages sit in today
 *   .claude/skills/diagnose/prod-sql.sh --csv "select id, replace(coalesce(title,''), ',', ' ') title from note_sets" > <dir>/sets.csv
 *
 *   npx tsx .claude/skills/diagnose/compare-grouping.mts <dir> [--detail <batchId>] [--old-evidence <dir2>]
 *
 * `--old-evidence <dir2>`: the old code reads each batch from <dir2> instead
 * (same file names). Use it for a parser change, which changes the titles
 * and page types a save holds: save every batch once with the old parser
 * into <dir2> and once with the new one into <dir>, and the compare shows
 * old parser + old grouping against new parser + new grouping.
 *
 * Per batch: how many groups and unsorted pages the old and the new code
 * make and how many pages sit in another group. For a batch that differs
 * (or with --detail): every group of both, with the note sets its pages sit
 * in today, and the moves counted by "old title → new title". --detail also
 * lists every page with its old and new group, page type (`*`: credited),
 * title, arrangers, footers and running titles (after `~`).
 *
 * "Now in" is what production made of the pages, merges and moves by hand
 * included. It is the truth only where a person has checked the set.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { groupPages } from "../../../packages/core/src/pipeline/group-pages.js"
import type { DocumentEvidence, PageGroup } from "../../../packages/core/src/pipeline/group-pages.js"

interface SavedBatch {
  titleHint: string | null
  documents: Array<{ name: string }>
  evidence: DocumentEvidence[]
  setOf: Array<[string, string]>
}
type Grouper = (docs: DocumentEvidence[], opts: { titleHint: string | null }) => PageGroup[]

const dir = process.argv[2]
if (!dir) {
  console.error("usage: compare-grouping.mts <dir> [--detail <batchId>]   (see the header)")
  process.exit(1)
}
const detailAt = process.argv.indexOf("--detail")
const detail = detailAt < 0 ? null : process.argv[detailAt + 1]
const oldEvidenceAt = process.argv.indexOf("--old-evidence")
const oldDir = oldEvidenceAt < 0 ? dir : process.argv[oldEvidenceAt + 1]
const old = (await import(pathToFileURL(resolve(dir, "old-group-pages.ts")).href)) as { groupPages: Grouper }

const setTitles = new Map<string, string>()
if (existsSync(`${dir}/sets.csv`)) {
  for (const line of readFileSync(`${dir}/sets.csv`, "utf8").trim().split("\n").slice(1)) {
    const comma = line.indexOf(",")
    setTitles.set(line.slice(0, comma), line.slice(comma + 1))
  }
}

const UNSORTED = "~unsorted"
// A page in no group at all (a bug in the code under comparison) reads as missing.
const label = (group: PageGroup | undefined) =>
  group === undefined ? "~missing" : group.unsure ? UNSORTED : (group.title ?? UNSORTED)
const unsortedPages = (groups: PageGroup[]) => groups.filter((g) => g.unsure).reduce((n, g) => n + g.pageIds.length, 0)
const indexOf = (groups: PageGroup[]) => new Map(groups.flatMap((g, i) => g.pageIds.map((id) => [id, i] as const)))

let total = 0
let moved = 0
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const id = file.replace(/\.json$/, "")
  if (detail && detail !== id) continue
  const saved = JSON.parse(readFileSync(`${dir}/${file}`, "utf8")) as SavedBatch
  const setOf = new Map(saved.setOf)
  const pages = saved.evidence.flatMap((d) => d.pages)
  const oldSaved = oldDir === dir ? saved : (JSON.parse(readFileSync(`${oldDir}/${file}`, "utf8")) as SavedBatch)
  const before = old.groupPages(oldSaved.evidence, { titleHint: oldSaved.titleHint })
  const after = groupPages(saved.evidence, { titleHint: saved.titleHint })
  const [oldAt, newAt] = [indexOf(before), indexOf(after)]
  const labelAt = (groups: PageGroup[], at: Map<string, number>, pageId: string) => label(groups[at.get(pageId) ?? -1])
  const differ = pages.filter((p) => labelAt(before, oldAt, p.id) !== labelAt(after, newAt, p.id))
  total += pages.length
  moved += differ.length

  const sets = (groups: PageGroup[]) => groups.filter((g) => !g.unsure).length
  console.log(
    `\n== ${id}: ${saved.documents.length} files, ${pages.length} pages; ` +
      `old ${sets(before)} sets + ${unsortedPages(before)} unsorted; ` +
      `new ${sets(after)} sets + ${unsortedPages(after)} unsorted; ${differ.length} pages differ`,
  )
  if (differ.length === 0 && !detail) continue

  const describe = (groups: PageGroup[]) =>
    groups.forEach((group, i) => {
      const now = new Map<string, number>()
      for (const pageId of group.pageIds) {
        const set = setOf.get(pageId) ?? "?"
        const name = setTitles.get(set) || set
        now.set(name, (now.get(name) ?? 0) + 1)
      }
      const sitsIn = [...now].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name}×${n}`)
      const what = group.unsure ? `UNSORTED (${group.titles.slice(0, 3).join(" | ")})` : JSON.stringify(group.title)
      console.log(`    g${i} ${String(group.pageIds.length).padStart(4)}p ${what}  ← now in: ${sitsIn.join(", ")}`)
    })
  console.log("  old:")
  describe(before)
  console.log("  new:")
  describe(after)
  const moves = new Map<string, number>()
  for (const page of differ) {
    const move = `${labelAt(before, oldAt, page.id)} → ${labelAt(after, newAt, page.id)}`
    moves.set(move, (moves.get(move) ?? 0) + 1)
  }
  console.log("  moves:")
  for (const [move, n] of [...moves].sort((a, b) => b[1] - a[1])) console.log(`    ${n}× ${move}`)

  if (!detail) continue
  // With old evidence, a page whose title the old parser read otherwise shows both.
  const oldTitles = new Map(oldSaved.evidence.flatMap((d) => d.pages.map((p) => [p.id, p.title] as const)))
  const oldTitle = (id: string, now: string) => {
    const was = oldTitles.get(id)
    return was === undefined || was === now ? "" : `${JSON.stringify(was).slice(0, 30)} → `
  }
  saved.evidence.forEach((doc, at) => {
    console.log(`  -- ${saved.documents[at].name} (${doc.pages.length} pages)`)
    doc.pages.forEach((page, i) =>
      console.log(
        `   ${String(i + 1).padStart(3)} o${String(oldAt.get(page.id)).padEnd(3)} n${String(newAt.get(page.id)).padEnd(3)} ` +
          `${((page.pageType ?? "-") + (page.credited ? "*" : "")).padEnd(11)} ${oldTitle(page.id, page.title)}${JSON.stringify(page.title).slice(0, 44).padEnd(44)} ` +
          `${(page.arrangers ?? []).join(",").slice(0, 22).padEnd(22)} ${(page.fingerprints ?? []).join(" ")}` +
          ((page.runningTitles?.length ?? 0) > 0 ? `  ~ ${page.runningTitles?.join(" | ")}` : ""),
      ),
    )
  })
}
console.log(`\ntotal ${total} pages, ${moved} differ`)
