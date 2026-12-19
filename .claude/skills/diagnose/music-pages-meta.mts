/**
 * What each shown page of an org says about itself (voice, named or not,
 * printed page, approved), beside the scores of `music-matrix.mts`, for
 * `music-reference-replay.py`. Read-only. Run from apps/web:
 *
 *   npx tsx --env-file=.env.local ../../.claude/skills/diagnose/music-pages-meta.mts <outDir> <orgId>
 */
import { createRequire } from "node:module"
import { writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
const web = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web")
const { db } = await import(join(web, "src/db/index.ts"))
const { readPageEvidence } = await import(join(web, "src/lib/staged-page-evidence.ts"))
const { sql } = createRequire(join(web, "package.json"))("drizzle-orm")
const { namedPages } = await import(join(web, "../../packages/core/dist/music/index.js"))
const [out, org] = process.argv.slice(2)
if (!out || !org) {
  console.error("usage: music-pages-meta.mts <outDir> <orgId>")
  process.exit(1)
}
const rows = (await db.execute(sql`select f.id, f.note_set_id sid, n.title, n.ingest_title, n.arranger, f.sort_order, f.page_category cat, f.assigned_instrument ins, f.page_approved_at is not null approved, f.batch_document_id doc, d.batch_id batch,
 exists (select 1 from ingest_batches b where b.staging_note_set_id=n.id) holder
 from files f join note_sets n on n.id=f.note_set_id left join ingest_batch_documents d on d.id=f.batch_document_id where n.org_id=${org} and f.ignored_at is null and f.duplicate_of_id is null`)).rows as any[]
const ev = await readPageEvidence(rows.map(r => r.id))
const by = new Map<string, any[]>()
for (const r of rows) by.set(r.sid, [...(by.get(r.sid) ?? []), r])
const named = new Set<string>()
for (const rs of by.values()) {
  if (rs[0].holder) continue
  const own = rs.flatMap(r => { const e = ev.get(r.id); return e ? [{ id: r.id, title: e.title, fingerprints: e.fingerprints, runningTitles: e.runningTitles }] : [] })
  for (const id of namedPages(own, [rs[0].title, rs[0].ingest_title])) named.add(id)
}
writeFileSync(join(out, "meta.json"), JSON.stringify(rows.map(r => ({ ...r, named: named.has(r.id), printedPage: ev.get(r.id)?.printedPage ?? null, staffWidth: ev.get(r.id)?.staffWidth ?? null, arrangers: ev.get(r.id)?.arrangers ?? [] }))))
console.log(rows.length, named.size)
process.exit(0)
