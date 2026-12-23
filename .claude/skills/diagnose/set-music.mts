/**
 * Which part is a page with no header? Compares its music with the other pages
 * of the same set, by the bar facts already read (`omr_jobs`). Read-only.
 * Prints scores, bar counts and the key a page is written in, never a bar fact.
 *
 *   cd apps/web
 *   npx tsx --env-file=.env.local ../../.claude/skills/diagnose/set-music.mts <noteSetId> [--pages <sort order or file id>,...] [--top 5] [--concert <sort order or file id>]
 *
 * Without `--pages`: every shown page with no category. For each: the nearest
 * labelled pages by `barScore`, and what it is written in (C, F, Bb, Eb), from its key
 * signature against a page in C (`--concert`, else the first labelled flute,
 * oboe, bassoon, trombone or tuba page with no other key).
 *
 * Read both together. The score takes the key out, so parts that play the same
 * line in a small-band edition all tie: there the written key and the clef tell
 * horn (F) from alto sax (Eb) and flute (C). A score far above that of an
 * unrelated piece also says that two editions are one piece.
 */
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { MusicFeatures } from "@notegruva/core/music"

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, "../../../apps/web")
const { db } = await import(join(web, "src/db/index.ts"))
const { readBarFacts } = await import(join(web, "src/lib/bar-facts-store.ts"))
const { sql } = createRequire(join(web, "package.json"))("drizzle-orm") as typeof import("drizzle-orm")
const { barScore, musicFeatures, musicPile } = (await import(join(here, "../../../packages/core/dist/music/index.js"))) as typeof import("@notegruva/core/music")

const [noteSetId, ...args] = process.argv.slice(2)
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
if (!/^[A-Za-z0-9_-]{6,40}$/.test(noteSetId ?? "")) {
  console.error("usage: set-music.mts <noteSetId> [--pages <sort order or file id>,...] [--top 5] [--concert <sort order or file id>]")
  process.exit(2)
}

interface Page {
  id: string
  so: string
  dup: boolean
  cat: string | null
  inst: string | null
  voice: string | null
  key: string | null
  clef: string | null
}
const pages = (
  await db.execute(sql`
    select f.id, f.sort_order::text so, f.duplicate_of_id is not null dup, f.page_category::text cat,
           f.assigned_instrument->>'name' inst, f.assigned_instrument->>'voice' voice,
           f.assigned_instrument->>'key' key, sr.result->>'detectedClef' clef
    from files f join omr_jobs j on j.file_id = f.id and j.status = 'done'
    left join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract'
    where f.note_set_id = ${noteSetId} and f.ignored_at is null
    order by f.sort_order, f.id`)
).rows as Page[]

const music = new Map<string, MusicFeatures>()
const fifths = new Map<string, number>()
for (let round = 0; round < 3; round++) {
  const missing = pages.map((p) => p.id).filter((id) => !music.has(id))
  for (let i = 0; i < missing.length; i += 50) {
    for (const [id, facts] of await readBarFacts(missing.slice(i, i + 50))) {
      music.set(id, musicFeatures(facts))
      const count = new Map<number, number>()
      for (const bar of facts.bars) count.set(bar.key, (count.get(bar.key) ?? 0) + 1)
      const usual = [...count].sort((a, b) => b[1] - a[1])[0]
      if (usual) fifths.set(id, usual[0])
    }
  }
}

const read = pages.filter((p) => music.has(p.id))
const picks = (list: string) => new Set(list.split(","))
const isPicked = (p: Page, set: Set<string>) => set.has(p.so) || set.has(p.id)
const wanted = flag("--pages")
const focus = read.filter((p) => (wanted ? isPicked(p, picks(wanted)) : !p.dup && !p.cat))
const concertFlag = flag("--concert")
const IN_C = new Set(["flute", "oboe", "bassoon", "trombone", "tuba"])
const concert = read.find((p) => (concertFlag ? isPicked(p, picks(concertFlag)) : !p.dup && IN_C.has(p.inst ?? "") && (!p.key || p.key === "C")))

const WRITTEN_IN: Readonly<Record<number, string>> = { 0: "C", 1: "F", 2: "Bb", 3: "Eb" }
function writtenIn(p: Page): string {
  const own = fifths.get(p.id)
  const base = concert && fifths.get(concert.id)
  if (own === undefined || base === undefined) return "?"
  return WRITTEN_IN[(((own - base) % 12) + 12) % 12] ?? "other"
}
const label = (p: Page) => `${p.so} ${p.inst ? `${p.inst} ${p.voice ?? ""}` : (p.cat ?? "no voice")}${p.dup ? " (copy)" : ""} [${p.clef ?? "?"} clef, written in ${writtenIn(p)}]`

const pile = musicPile(read.map((p) => music.get(p.id) as MusicFeatures))
const top = Number(flag("--top") ?? 5)
console.log(`${read.length} of ${pages.length} pages read; in C: ${concert ? concert.so : "no page found, give --concert"}`)
for (const page of focus) {
  const own = music.get(page.id) as MusicFeatures
  console.log(`\n${label(page)}  ${own.bars} bars`)
  const near = read
    .filter((o) => o.id !== page.id && !o.dup && o.inst)
    .map((o) => ({ o, score: barScore(own, music.get(o.id) as MusicFeatures, pile) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, top)
  for (const { o, score } of near) console.log(`  ${score.toFixed(1).padStart(6)}  ${label(o)}`)
}
process.exit(0)
