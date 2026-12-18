/**
 * Score every shown, read page of an org against every other one, by the
 * music read from them, and save the whole table. Read-only. For replaying
 * the music pass offline at other levels or with other candidate sets
 * (which sets a page may go to), without reading bar facts again.
 *
 *   cd apps/web
 *   npx tsx --env-file=.env.local ../../.claude/skills/diagnose/music-matrix.mts <outDir> --org <orgId> [--jobs 8]
 *
 * Writes `<outDir>/pages.json` (per page: id, set, set title, whether it is
 * unsorted, and the number of playing bars read) and `<outDir>/matrix.f32`
 * (n x n float32, row i = `barScore` of page i against page j, 0 on the
 * diagonal). A set's score for a page is the mean of the page's two best
 * scores among the set's pages, as `scoreMusicPlan` does. Holds scores and
 * counts only, never a bar fact.
 */
import { createRequire } from "node:module"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Worker } from "node:worker_threads"
import type { MusicFeatures } from "@notegruva/core/music"

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, "../../../apps/web")
const corePath = join(here, "../../../packages/core/dist/music/index.js")
const { db } = await import(join(web, "src/db/index.ts"))
const { readBarFacts } = await import(join(web, "src/lib/bar-facts-store.ts"))
const { sql } = createRequire(join(web, "package.json"))("drizzle-orm") as typeof import("drizzle-orm")
const { musicFeatures, musicPile } = (await import(corePath)) as typeof import("@notegruva/core/music")

const [out, ...args] = process.argv.slice(2)
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const org = flag("--org")
if (!out || !org) {
  console.error("usage: music-matrix.mts <outDir> --org <orgId> [--jobs 8]")
  process.exit(1)
}

interface Page {
  id: string
  note_set_id: string
  title: string | null
  holder: boolean
}
const pages = (
  await db.execute(sql`
    select f.id, f.note_set_id, n.title,
           exists (select 1 from ingest_batches b where b.staging_note_set_id = n.id and (b.unsorted_pages > 0 or b.channel = 'moved')) as holder
    from files f join note_sets n on n.id = f.note_set_id join omr_jobs j on j.file_id = f.id and j.status = 'done'
    where n.org_id = ${org} and f.ignored_at is null and f.duplicate_of_id is null
    order by n.id, f.sort_order, f.id`)
).rows as Page[]

const read = new Map<string, MusicFeatures>()
for (let round = 0; round < 3; round++) {
  const missing = pages.map((p) => p.id).filter((id) => !read.has(id))
  for (let i = 0; i < missing.length; i += 50) {
    const facts = await readBarFacts(missing.slice(i, i + 50))
    for (const [id, f] of facts) read.set(id, musicFeatures(f))
  }
}
const list = pages.filter((p) => read.has(p.id))
const all = list.map((p) => read.get(p.id) as MusicFeatures)
const pile = musicPile(all)
const n = list.length
const matrix = new Float32Array(n * n)
const jobs = Number(flag("--jobs") ?? 8)
const worker = `
import { parentPort, workerData } from "node:worker_threads"
const { barScore } = await import(workerData.corePath)
const { all, pile, from, step } = workerData
for (let i = from; i < all.length; i += step) {
  const row = new Float32Array(all.length)
  for (let j = 0; j < all.length; j++) if (j !== i) row[j] = barScore(all[i], all[j], pile)
  parentPort.postMessage({ i, row })
}`
let done = 0
await Promise.all(
  Array.from({ length: jobs }, (_, from) =>
    new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL(`data:text/javascript,${encodeURIComponent(worker)}`), {
        workerData: { corePath: pathToFileURL(corePath).href, all, pile, from, step: jobs },
      })
      w.on("message", ({ i, row }: { i: number; row: Float32Array }) => {
        matrix.set(row, i * n)
        if (++done % 250 === 0) console.log(`${done} of ${n}`)
      })
      w.on("error", reject)
      w.on("exit", () => resolve())
    }),
  ),
)
mkdirSync(out, { recursive: true })
writeFileSync(
  join(out, "pages.json"),
  JSON.stringify(list.map((p, i) => ({ id: p.id, set: p.note_set_id, title: p.title, unsorted: p.holder, bars: all[i].playing }))),
)
writeFileSync(join(out, "matrix.f32"), Buffer.from(matrix.buffer))
console.log(`${pages.length} shown pages, ${n} read, matrix written to ${out}`)
process.exit(0)
