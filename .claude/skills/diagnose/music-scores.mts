/**
 * Why did the music say that? For each unsorted page of a batch: the candidate
 * sets and their scores, what the staging area offers (text or music), and what
 * a set's reference pages were. Scores, titles and counts only: never prints a
 * bar fact. Read-only.
 *
 *   cd apps/web && npx tsx --env-file=.env.local ../../.claude/skills/diagnose/music-scores.mts <batchId> [--pages]
 */
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const web = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web")
const lib = (name: string) => import(join(web, "src/lib", `${name}.ts`))
const { db } = await import(join(web, "src/db/index.ts"))
const { sql } = createRequire(join(web, "package.json"))("drizzle-orm") as typeof import("drizzle-orm")
const core = await import(join(web, "../../packages/core/dist/music/index.js"))
const { loadMusicPass } = await lib("music-pass")
const { readBarFacts } = await lib("bar-facts-store")
const { loadStagingArea } = await lib("staging-area")

const [batchId] = process.argv.slice(2).filter((a) => !a.startsWith("--"))
if (!/^[A-Za-z0-9_-]{6,40}$/.test(batchId ?? "")) {
  console.error("usage: music-scores.mts <batchId>")
  process.exit(1)
}
const pass = await loadMusicPass(batchId)
if ("skip" in pass) {
  console.log(`no pass: ${pass.skip}`)
  process.exit(0)
}
const titles = new Map<string, string>(
  ((await db.execute(sql`select id, title from note_sets where org_id = ${pass.orgId}`)).rows as Array<{ id: string; title: string | null }>).map(
    (r) => [r.id, (r.title ?? "").slice(0, 28)],
  ),
)
const facts = await readBarFacts(core.pagesToRead(pass.plan))
const features = new Map([...facts].map(([id, f]: [string, unknown]) => [id, core.musicFeatures(f)]))
const pile = core.musicPile([...features.values()])
const area = await loadStagingArea(pass.orgId)
const offered = new Map<string, string>()
for (const s of area.suggestions) {
  for (const p of s.pages) {
    const why = s.reasons.map((r: { kind: string }) => r.kind).join("+")
    offered.set(p.id, `${s.setIds.map((id: string) => titles.get(id)).join(" | ")} (${why})`)
  }
}
console.log(`${pass.unsorted} unsorted, ${pass.plan.length} with candidates, ${features.size} pages read`)
for (const entry of pass.plan) {
  const scores = core.scoreMusicPlan(entry, features, pile).sort((a: { score: number }, b: { score: number }) => b.score - a.score)
  const line = scores.map((s: { setId: string; score: number }) => `${titles.get(s.setId)} ${s.score.toFixed(1)}`).join(", ")
  console.log(`${entry.pageId}  offered: ${offered.get(entry.pageId) ?? "-"}\n    ${line || "no score"}`)
}
process.exit(0)
