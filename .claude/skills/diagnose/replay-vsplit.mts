/**
 * Replay the multi-voice page splitter (`detectVerticalSplits`, docs/spec.md
 * *Multi-voice page splitting*) on every page production cut in two.
 * Read-only: the page is rebuilt by stacking its slices' `raw` blobs (each is
 * its cut of the cleaned page, untrimmed), so no source PDF is needed.
 *
 *   npx tsx .claude/skills/diagnose/replay-vsplit.mts [--set <noteSetId>]
 *
 * Prints one line per cut page: set, page name, what prod stored per slice
 * (category, voice), and how many parts the checkout's splitter makes now.
 * Runs PaddleOCR locally (the gap and page-top checks), about a second a page.
 *
 * Needs DATABASE_URL, from apps/web/.env.local or the environment.
 */
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runPsql } from "./psql-env.mjs"
import { detectVerticalSplits } from "../../../packages/core/src/split/index.js"

const require = createRequire(new URL("../../../packages/image/package.json", import.meta.url))
const sharp = require("sharp") as typeof import("sharp")

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const line = readFileSync(join(repoRoot, "apps/web/.env.local"), "utf8")
    .split("\n")
    .find((l) => l.startsWith("DATABASE_URL="))
  if (!line) throw new Error("DATABASE_URL not found")
  return line.slice("DATABASE_URL=".length).replace(/^"|"$/g, "").trim()
}

interface Slice {
  set: string
  title: string
  name: string
  sort: number
  cat: string | null
  inst: string | null
  raw: string
}

const setArg = process.argv.indexOf("--set")
const setFilter = setArg > 0 ? `and f.note_set_id = '${process.argv[setArg + 1].replace(/[^\w-]/g, "")}'` : ""
const json = runPsql(databaseUrl(), `
  select json_agg(json_build_object('set', f.note_set_id, 'title', coalesce(n.title, ''), 'name', f.original_name,
    'sort', f.sort_order, 'cat', f.page_category, 'inst', f.assigned_instrument->>'name', 'raw', f.raw_blob_url))
  from files f join note_sets n on n.id = f.note_set_id
  where f.original_name like '%(del %' and f.raw_blob_url is not null ${setFilter}`)
const slices = (JSON.parse(json || "[]") as Slice[] | null) ?? []

const pages = new Map<string, Slice[]>()
for (const s of slices.sort((a, b) => a.sort - b.sort)) {
  const key = `${s.set}|${s.name.replace(/ \(del \d+\)$/, "")}`
  pages.set(key, [...(pages.get(key) ?? []), s])
}

async function stack(urls: string[]): Promise<Buffer> {
  const parts = await Promise.all(
    urls.map(async (u) => {
      const res = await fetch(u)
      if (!res.ok) throw new Error(`${res.status} for a raw blob`)
      const buf = Buffer.from(await res.arrayBuffer())
      const meta = await sharp(buf).metadata()
      return { buf, w: meta.width ?? 0, h: meta.height ?? 0 }
    }),
  )
  const width = Math.max(...parts.map((p) => p.w))
  const height = parts.reduce((sum, p) => sum + p.h, 0)
  let top = 0
  const layers = parts.map((p) => {
    const layer = { input: p.buf, top, left: 0 }
    top += p.h
    return layer
  })
  return sharp({ create: { width, height, channels: 3, background: "#ffffff" } }).composite(layers).png().toBuffer()
}

for (const [key, parts] of pages) {
  const [, name] = key.split("|")
  const page = await stack(parts.map((p) => p.raw))
  const result = await detectVerticalSplits(page)
  const stored = parts.map((p) => `${p.cat ?? "-"}${p.inst ? `:${p.inst}` : ""}`).join(" / ")
  console.log(
    `${parts[0].title.slice(0, 20).padEnd(20)} ${name.slice(-24).padEnd(24)} prod ${parts.length} [${stored}]  now ${result.split ? result.parts.length : 1}`,
  )
}
