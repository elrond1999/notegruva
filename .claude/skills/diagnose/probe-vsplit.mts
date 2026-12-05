/**
 * Print what the multi-voice splitter's two OCR checks read on every page
 * production cut in two: the band around the cut (`verifyCutHasVoiceHeader`)
 * and the page top (`pageTopSharesVoice`). Text and box sizes only, no page
 * image is written. Use it next to `replay-vsplit.mts` to see why a cut was
 * accepted before changing the rule.
 *
 *   npx tsx .claude/skills/diagnose/probe-vsplit.mts [--set <noteSetId>]
 *
 * Per line: band, distance below the cut in page pixels (negative = above),
 * text height, left edge and width as fractions of the page width, the text.
 * The page is rebuilt by stacking its slices' raw blobs, and the cut is where
 * production cut it. Runs PaddleOCR locally.
 */
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runPsql } from "./psql-env.mjs"
import { detectWithPaddle } from "../../../packages/ocr/src/index.js"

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

const setArg = process.argv.indexOf("--set")
const setFilter = setArg > 0 ? `and f.note_set_id = '${process.argv[setArg + 1].replace(/[^\w-]/g, "")}'` : ""
const json = runPsql(databaseUrl(), `
  select json_agg(json_build_object('name', left(coalesce(n.title, ''), 18) || ' ' || f.original_name, 'sort', f.sort_order, 'raw', f.raw_blob_url))
  from files f join note_sets n on n.id = f.note_set_id where f.original_name like '%(del %' and f.raw_blob_url is not null ${setFilter}`)
const slices = (JSON.parse(json || "[]") as Array<{ name: string; sort: number; raw: string }> | null) ?? []
const pages = new Map<string, typeof slices>()
for (const s of slices.sort((a, b) => a.sort - b.sort)) {
  const key = s.name.replace(/ \(del \d+\)$/, "")
  pages.set(key, [...(pages.get(key) ?? []), s])
}

async function band(page: Buffer, label: string, top: number, height: number, width: number, cutY: number) {
  const buf = await sharp(page).extract({ left: 0, top, width, height }).resize({ width: Math.min(1600, width) }).png().toBuffer()
  const scale = width / Math.min(1600, width)
  for (const l of await detectWithPaddle(buf)) {
    if (!l.box || l.box.length === 0) continue
    const xs = l.box.map((p) => p[0] * scale)
    const ys = l.box.map((p) => p[1] * scale + top)
    const y = (Math.min(...ys) + Math.max(...ys)) / 2
    console.log(
      `  ${label} y${String(Math.round(y - cutY)).padStart(6)} h${String(Math.round(Math.max(...ys) - Math.min(...ys))).padStart(4)} ` +
        `x${(Math.min(...xs) / width).toFixed(2)} w${((Math.max(...xs) - Math.min(...xs)) / width).toFixed(2)}  ${l.text.trim()}`,
    )
  }
}

for (const [name, parts] of pages) {
  const bufs = await Promise.all(parts.map(async (p) => Buffer.from(await (await fetch(p.raw)).arrayBuffer())))
  const metas = await Promise.all(bufs.map((b) => sharp(b).metadata()))
  const width = Math.max(...metas.map((m) => m.width ?? 0))
  const height = metas.reduce((sum, m) => sum + (m.height ?? 0), 0)
  let top = 0
  const layers = bufs.map((input, i) => {
    const layer = { input, top, left: 0 }
    top += metas[i].height ?? 0
    return layer
  })
  const page = await sharp({ create: { width, height, channels: 3, background: "#ffffff" } }).composite(layers).png().toBuffer()
  const cutY = metas[0].height ?? 0
  console.log(`\n== ${name}  ${width}x${height}  cut at ${cutY} (${(cutY / height).toFixed(2)})`)
  const bandH = Math.floor(height * 0.2)
  await band(page, "top", 0, Math.min(cutY, bandH), width, cutY)
  await band(page, "gap", Math.max(0, Math.floor(cutY - bandH / 2)), Math.min(bandH, height - Math.max(0, Math.floor(cutY - bandH / 2))), width, cutY)
  await band(page, "end", height - Math.floor(height * 0.08), Math.floor(height * 0.08), width, cutY)
}
