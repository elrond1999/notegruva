/**
 * Score every pair of pages that share a voice slot (same set, instrument
 * name, key, voice and clef, as `voiceSlot`; this is stricter than the real
 * slot for baritone and euphonium, which keep the clef out) on the three signals voice dedupe could use, so a missed or
 * a wrong merge can be judged with numbers instead of guesses.
 *
 * Usage (from the repo root; read-only against prod):
 *   npx tsx .claude/skills/diagnose/voice-pair-sim.mts <noteSetId>
 *   npx tsx .claude/skills/diagnose/voice-pair-sim.mts --all     # every set, summary per kind
 *
 * Columns: dHash distance (`extract.imageHash`), similarity of `ocrText`
 * (header-filtered, usually just the instrument label) and of the full
 * `rawLines` text (tempo marks, dynamics, rehearsal numbers: the real twin
 * signal). `kind` is `twin` when one page is already a duplicate of the
 * other, `p1p2` when their page markers differ, else `?`.
 *
 * Needs DATABASE_URL (apps/web/.env.local or the environment).
 */
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runPsql } from "./psql-env.mjs"
import { textSimilarity } from "../../../packages/core/src/text/similarity.js"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const line = readFileSync(join(repoRoot, "apps/web/.env.local"), "utf8")
    .split("\n")
    .find((l) => l.startsWith("DATABASE_URL="))
  if (!line) throw new Error("DATABASE_URL not found in apps/web/.env.local")
  return line.slice("DATABASE_URL=".length).replace(/^"|"$/g, "").trim()
}

interface PairRow {
  kind: string
  a: string
  b: string
  slot: string
  ha: string | null
  hb: string | null
  oa: string | null
  ob: string | null
  ra: string | null
  rb: string | null
}

const arg = process.argv[2]
if (!arg) {
  console.error("usage: voice-pair-sim.mts <noteSetId> | --all")
  process.exit(1)
}
const all = arg === "--all"
if (!all && !/^[A-Za-z0-9_-]+$/.test(arg)) throw new Error("bad note set id")

const query = `
with p as (
  select f.id, f.note_set_id ns, f.original_name nm,
         f.assigned_instrument->>'name' n, f.assigned_instrument->>'voice' v,
         coalesce(f.assigned_instrument->>'clef','') c, coalesce(f.assigned_instrument->>'key','') k,
         coalesce((f.assigned_instrument->>'pageIndex')::int, 1) pi, f.duplicate_of_id d
  from files f
  where f.page_category = 'instrument' and f.ignored_at is null
    and f.assigned_instrument->>'name' is not null
    ${all ? "" : `and f.note_set_id = '${arg}'`}
),
pairs as (
  select a.id a, b.id b, a.n || ' ' || a.k || ' ' || a.v || coalesce(nullif(' ' || a.c, ' '), '') slot,
         case when a.d = b.id or b.d = a.id or (a.d is not null and a.d = b.d) then 'twin'
              when a.pi <> b.pi then 'p1p2' else '?' end kind
  from p a join p b on a.ns = b.ns and a.n = b.n and a.k = b.k and a.v = b.v and a.c = b.c and a.id < b.id
),
ex as (
  select sr.file_id id, sr.result->>'imageHash' h, sr.result->>'ocrText' o,
         (select string_agg(l->>'text', ' ') from jsonb_array_elements(sr.result->'rawLines') l) r
  from stage_runs sr where sr.stage = 'extract'
    and sr.file_id in (select a from pairs union select b from pairs)
)
select coalesce(json_agg(json_build_object('kind', kind, 'a', a, 'b', b, 'slot', slot,
  'ha', xa.h, 'hb', xb.h, 'oa', xa.o, 'ob', xb.o, 'ra', xa.r, 'rb', xb.r)), '[]')
from pairs left join ex xa on xa.id = pairs.a left join ex xb on xb.id = pairs.b`

const rows: PairRow[] = JSON.parse(runPsql(databaseUrl(), query) || "[]")

function hamming(a: string | null, b: string | null): number | null {
  if (!a || !b) return null
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`)
  let n = 0
  while (x > 0n) {
    n += Number(x & 1n)
    x >>= 1n
  }
  return n
}

const scored = rows.map((r) => ({
  ...r,
  dhash: hamming(r.ha, r.hb),
  header: textSimilarity(r.oa ?? "", r.ob ?? ""),
  full: textSimilarity(r.ra ?? "", r.rb ?? ""),
}))

if (!all) {
  for (const s of scored.sort((x, y) => y.full - x.full)) {
    console.log(
      `${s.kind.padEnd(4)} ${s.slot.padEnd(22)} ${s.a} ${s.b}  dhash ${String(s.dhash ?? "-").padStart(2)}  header ${s.header.toFixed(2)}  full ${s.full.toFixed(2)}`,
    )
  }
}

const byKind = new Map<string, number[]>()
for (const s of scored) {
  const list = byKind.get(s.kind) ?? []
  list.push(s.full)
  byKind.set(s.kind, list)
}
console.log("\nfull-text similarity per kind:")
for (const [kind, values] of byKind) {
  values.sort((x, y) => x - y)
  const q = (p: number) => values[Math.floor(p * (values.length - 1))].toFixed(2)
  console.log(`${kind.padEnd(4)} n=${values.length}  min ${q(0)}  p50 ${q(0.5)}  p90 ${q(0.9)}  max ${q(1)}`)
}
if (all) {
  console.log("\nclosest pairs that are not known twins:")
  for (const s of scored.filter((x) => x.kind !== "twin").sort((x, y) => y.full - x.full).slice(0, 8)) {
    console.log(`${s.kind.padEnd(4)} ${s.slot.padEnd(22)} ${s.a} ${s.b}  dhash ${String(s.dhash ?? "-").padStart(2)}  full ${s.full.toFixed(2)}`)
  }
}
