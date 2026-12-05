// How good are footer fingerprints (catalog numbers, copyright lines) at
// telling songs apart? Read-only sweep over every note set: the set a page
// sits in now is the truth. Prints, per fingerprint kind, how many non-blank
// pages carry one, and every fingerprint seen in sets whose titles differ
// (a collision: grouping on it would merge two songs). Run before changing
// `footerFingerprints` or how grouping uses it.
//
// Run: cd apps/web && npx tsx --env-file=.env.local scripts/footer-fingerprint-sweep.mts [--sets]
//   --sets  also list each set's fingerprints (several catalog numbers in
//           one set are misreads or a mixed set)

import { titlesSimilar, usableTitle } from "@notegruva/core/pipeline"
import { footerFingerprints, type PositionedLine } from "@notegruva/parser"

const showSets = process.argv.includes("--sets")

const { db } = await import("../src/db/index.js")
const { files, noteSets, stageRuns } = await import("../src/db/schema.js")
const { and, eq, inArray, isNull, sql } = await import("drizzle-orm")

const sets = await db
  .select({ id: noteSets.id, title: noteSets.title, ingestTitle: noteSets.ingestTitle })
  .from(noteSets)
  .where(sql`${noteSets.title} IS NOT NULL OR ${noteSets.ingestTitle} IS NOT NULL`)

const kindOf = (fp: string) => fp.slice(0, fp.indexOf(":"))
const pagesWith = new Map<string, number>()
let nonBlank = 0
let anyFp = 0
/** fingerprint -> set ids it was seen in */
const seenIn = new Map<string, Set<string>>()
const titleOf = new Map<string, string>()
const perSet = new Map<string, Map<string, number>>()

for (const set of sets) {
  const title = usableTitle(set.title ?? set.ingestTitle ?? "")
  if (!title) continue
  titleOf.set(set.id, title)
  const rows = await db
    .select({ id: files.id, analysis: files.cleanAnalysis })
    .from(files)
    .where(and(eq(files.noteSetId, set.id), isNull(files.duplicateOfId)))
  const pages = rows.filter((r) => !(r.analysis as { isBlank?: boolean } | null)?.isBlank)
  if (pages.length === 0) continue
  const runs = await db
    .select({ fileId: stageRuns.fileId, result: stageRuns.result })
    .from(stageRuns)
    .where(and(eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done"), inArray(stageRuns.fileId, pages.map((p) => p.id))))
  const counts = new Map<string, number>()
  for (const run of runs) {
    const r = run.result as { rawLines?: PositionedLine[]; pageHeight?: number } | null
    const fps = footerFingerprints(r?.rawLines ?? [], r?.pageHeight ?? 0)
    nonBlank++
    if (fps.length > 0) anyFp++
    for (const kind of new Set(fps.map(kindOf))) pagesWith.set(kind, (pagesWith.get(kind) ?? 0) + 1)
    for (const fp of fps) {
      if (!seenIn.has(fp)) seenIn.set(fp, new Set())
      seenIn.get(fp)?.add(set.id)
      counts.set(fp, (counts.get(fp) ?? 0) + 1)
    }
  }
  perSet.set(set.id, counts)
}

const pct = (n: number) => `${n} (${nonBlank ? Math.round((100 * n) / nonBlank) : 0}%)`
console.log(`sets with a title: ${titleOf.size}, non-blank pages: ${nonBlank}, with any fingerprint: ${pct(anyFp)}`)
for (const [kind, n] of pagesWith) console.log(`  ${kind}: ${pct(n)}`)

console.log("\ncollisions (one fingerprint, sets with different titles):")
let collisions = 0
for (const [fp, ids] of seenIn) {
  const titles = [...new Set([...ids].map((id) => titleOf.get(id) ?? ""))]
  const distinct = titles.filter((t, i) => !titles.slice(0, i).some((u) => titlesSimilar(u, t)))
  if (distinct.length < 2) continue
  collisions++
  console.log(`  ${fp}: ${distinct.map((t) => JSON.stringify(t)).join(", ")}`)
}
const byKind = new Map<string, number>()
for (const fp of seenIn.keys()) byKind.set(kindOf(fp), (byKind.get(kindOf(fp)) ?? 0) + 1)
console.log(`  ${collisions} of ${seenIn.size} fingerprints (${[...byKind].map(([k, n]) => `${k} ${n}`).join(", ")})`)

if (showSets) {
  console.log("\nper set:")
  for (const [id, counts] of perSet) {
    if (counts.size === 0) continue
    const list = [...counts].sort((a, b) => b[1] - a[1]).map(([fp, n]) => `${fp}×${n}`)
    console.log(`  ${id} ${JSON.stringify(titleOf.get(id))}: ${list.join("  ")}`)
  }
}
process.exit(0)
