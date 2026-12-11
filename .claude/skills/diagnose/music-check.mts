/**
 * Check an org's sorting against the music read from its pages (`omr_jobs`,
 * `pnpm ops music-read-all`). Read-only. Findings to verify against the printed
 * text, not facts. Writes ids, titles, scores and counts, never a bar fact.
 *
 *   cd apps/web
 *   npx tsx --env-file=.env.local ../../.claude/skills/diagnose/music-check.mts copies <out.json> --org <orgId> [--set <noteSetId>]
 *   npx tsx --env-file=.env.local ../../.claude/skills/diagnose/music-check.mts sets   <out.json> --org <orgId> [--jobs 8]
 *   npx tsx --env-file=.env.local ../../.claude/skills/diagnose/music-check.mts twins  <out.json> --org <orgId> [--set <noteSetId>]
 *
 * copies: every page hidden as a copy, against the page it hides behind: the
 *   share of bars with the same rhythm, and with the same rhythm and pitches.
 * sets: every shown or unsorted page against every set's shown pages (the mean
 *   of its two best pages, as the app scores a set), and how far its own set is
 *   behind the best one.
 * copies --pairs <file.csv>: the same for pairs you give it (page,behind per line),
 *   so a rehearsal's newly hidden pages can be judged before production hides them.
 * twins: every two pages shown in the same set that have the same music (70% of
 *   the bars or more, rhythm and pitches): copies nobody hid, or parts that
 *   double each other (trombone and baritone), so read the part names too.
 */
import { createRequire } from "node:module"
import { readFileSync, writeFileSync } from "node:fs"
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

const [mode, out, ...args] = process.argv.slice(2)
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const org = flag("--org")
if (!out || !org || !["copies", "sets", "twins"].includes(mode ?? "")) {
  console.error("usage: music-check.mts copies|sets|twins <out.json> --org <orgId> [--set <noteSetId>] [--pairs <file.csv>] [--jobs 8]")
  process.exit(1)
}

interface Page {
  id: string
  note_set_id: string
  duplicate_of_id: string | null
  title: string | null
  holder: boolean
  read: boolean
}
const onlySet = flag("--set")
const pages = (
  await db.execute(sql`
    select f.id, f.note_set_id, f.duplicate_of_id, n.title, coalesce(j.status = 'done', false) as read,
           exists (select 1 from ingest_batches b where b.staging_note_set_id = n.id and (b.unsorted_pages > 0 or b.channel = 'moved')) as holder
    from files f join note_sets n on n.id = f.note_set_id left join omr_jobs j on j.file_id = f.id
    where n.org_id = ${org} and f.ignored_at is null ${onlySet ? sql`and n.id = ${onlySet}` : sql``}
    order by n.id, f.sort_order, f.id`)
).rows as Page[]
const byId = new Map(pages.map((p) => [p.id, p]))

/** In chunks, and a page that was read but not fetched is asked for again: a storage hiccup must not look like "no music". */
async function features(ids: string[]): Promise<Map<string, MusicFeatures>> {
  const found = new Map<string, MusicFeatures>()
  for (let round = 0; round < 3; round++) {
    const missing = ids.filter((id) => !found.has(id))
    for (let i = 0; i < missing.length; i += 50) {
      const facts = await readBarFacts(missing.slice(i, i + 50))
      for (const [id, f] of facts) found.set(id, musicFeatures(f))
    }
  }
  return found
}

/** Longest run of bars in the same order, as a share of the longer page's playing bars. */
function sameBars(a: MusicFeatures, b: MusicFeatures, pitch: boolean): number {
  const tokens = (f: MusicFeatures) =>
    f.rhythm.flatMap((r, i) => (f.rest[i] ? [] : [pitch ? `${r}|${f.beats[i].join(",")}` : r]))
  const [x, y] = [tokens(a), tokens(b)]
  if (x.length === 0 || y.length === 0) return Number.NaN
  let previous = new Array<number>(y.length + 1).fill(0)
  for (const token of x) {
    const row = [0]
    for (let j = 0; j < y.length; j++) row.push(token === y[j] ? previous[j] + 1 : Math.max(previous[j + 1], row[j]))
    previous = row
  }
  return previous[y.length] / Math.max(x.length, y.length)
}

if (mode === "copies") {
  const given = flag("--pairs")
  const hidden = given
    ? readFileSync(given, "utf8").split("\n").filter(Boolean).map((l) => l.split(","))
    : pages.flatMap((p) => (p.duplicate_of_id === null ? [] : [[p.id, p.duplicate_of_id]]))
  const pairs = hidden.flatMap(([id, behindId]) => {
    const [page, behind] = [byId.get(id), byId.get(behindId)]
    return page?.read && behind?.read ? [{ page, behind }] : []
  })
  const read = await features([...new Set(pairs.flatMap((p) => [p.page.id, p.behind.id]))])
  const rows = pairs.flatMap(({ page, behind }) => {
    const [a, b] = [read.get(page.id), read.get(behind.id)]
    if (!a || !b) return []
    return [{ set: page.title, page: page.id, behind: behind.id, bars: [a.playing, b.playing], rhythm: sameBars(a, b, false), pitch: sameBars(a, b, true) }]
  })
  writeFileSync(out, JSON.stringify(rows, null, 1))
  const under = (x: number) => rows.filter((r) => r.rhythm < x).length
  console.log(`${hidden.length} hidden pages, ${rows.length} compared with the page they hide behind`)
  console.log(`same rhythm in under 30% of the bars: ${under(0.3)}, under 50%: ${under(0.5)}, under 70%: ${under(0.7)}`)
  process.exit(0)
}

const shown = pages.filter((p) => p.duplicate_of_id === null && p.read)
const read = await features(shown.map((p) => p.id))

if (mode === "twins") {
  const bySet = Map.groupBy(
    shown.filter((p) => !p.holder && read.has(p.id)),
    (p) => p.note_set_id,
  )
  const rows = [...bySet.values()].flatMap((list) =>
    list.flatMap((a, i) =>
      list.slice(i + 1).flatMap((b) => {
        const [x, y] = [read.get(a.id) as MusicFeatures, read.get(b.id) as MusicFeatures]
        // Two nearly empty pages are alike by chance.
        if (Math.min(x.playing, y.playing) < 8) return []
        const pitch = sameBars(x, y, true)
        return pitch >= 0.7 ? [{ set: a.title, setId: a.note_set_id, pages: [a.id, b.id], bars: [x.playing, y.playing], pitch }] : []
      }),
    ),
  )
  writeFileSync(out, JSON.stringify(rows, null, 1))
  console.log(`${rows.length} pairs of shown pages with the same music, in ${new Set(rows.map((r) => r.setId)).size} sets`)
  process.exit(0)
}

const list = shown.filter((p) => read.has(p.id))
const all = list.map((p) => read.get(p.id) as MusicFeatures)
const pile = musicPile(all)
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
interface Finding {
  page: string
  own: string | null
  ownSet: string
  unsorted: boolean
  ownScore: number | null
  best: Array<{ set: string; title: string | null; score: number; pages: string[] }>
}
const findings: Finding[] = []
const judge = (i: number, row: Float32Array) => {
  const bySet = new Map<string, Array<{ id: string; score: number }>>()
  list.forEach((p, j) => {
    if (j === i || p.holder) return
    const at = bySet.get(p.note_set_id) ?? []
    at.push({ id: p.id, score: row[j] })
    bySet.set(p.note_set_id, at)
  })
  const ranked = [...bySet].map(([set, scores]) => {
    const top = scores.sort((a, b) => b.score - a.score).slice(0, 2)
    return { set, title: byId.get(top[0].id)?.title ?? null, score: top.reduce((s, t) => s + t.score, 0) / top.length, pages: top.map((t) => t.id) }
  })
  ranked.sort((a, b) => b.score - a.score)
  const page = list[i]
  const own = ranked.find((r) => r.set === page.note_set_id)
  findings.push({ page: page.id, own: page.title, ownSet: page.note_set_id, unsorted: page.holder, ownScore: own?.score ?? null, best: ranked.slice(0, 3) })
}
await Promise.all(
  Array.from({ length: jobs }, (_, from) =>
    new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL(`data:text/javascript,${encodeURIComponent(worker)}`), { workerData: { corePath: pathToFileURL(corePath).href, all, pile, from, step: jobs } })
      w.on("message", ({ i, row }: { i: number; row: Float32Array }) => judge(i, row))
      w.on("error", reject)
      w.on("exit", () => resolve())
    }),
  ),
)
writeFileSync(out, JSON.stringify(findings, null, 1))
const sorted = findings.filter((f) => !f.unsorted)
const other = sorted.filter((f) => f.best[0] && f.best[0].set !== f.ownSet)
console.log(`${shown.length} shown pages read, ${findings.length} judged (${findings.length - sorted.length} unsorted)`)
console.log(`sorted pages whose own set scores best: ${sorted.length - other.length} of ${sorted.length}`)
for (const lead of [5, 10, 20]) {
  console.log(`  another set is best by ${lead} or more: ${other.filter((f) => f.best[0].score - (f.ownScore ?? 0) >= lead).length}`)
}
console.log(`unsorted pages with a set at 20 or more: ${findings.filter((f) => f.unsorted && f.best[0]?.score >= 20).length}`)
process.exit(0)
