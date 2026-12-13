/**
 * What would a smaller copy of each page cost? For each sampled page it fetches the
 * cleaned image into memory (never to disk), makes WebP copies at a few widths and
 * qualities with sharp on one thread, and records bytes and encode time.
 *
 *   prod-sql.sh --csv "select id, cleaned_blob_url, preview_blob_url from files order by random() limit 200" > <s>/sample.csv
 *   npx tsx .claude/skills/diagnose/image-variant-cost.mts <s>/sample.csv <s>/results.json   (run from the repo root)
 *
 * First used 2026-12-13 for the lightbox display copy (SKILL.md, *Cost of a page image variant*).
 */
import { createRequire } from "node:module"
import { readFileSync, writeFileSync } from "node:fs"
const require = createRequire(process.cwd() + "/packages/image/package.json")
const sharp = require("sharp") as typeof import("sharp")
sharp.concurrency(1)
sharp.cache(false)
const [csv, out] = process.argv.slice(2)
const rows = readFileSync(csv, "utf8").trim().split("\n").slice(1).map((l) => l.split(","))
const WIDTHS = [1400, 1600, 2000]
const results: unknown[] = []
const pool = 6
let next = 0
async function one(id: string, cleaned: string, preview: string) {
  const t0 = performance.now()
  const res = await fetch(cleaned)
  if (!res.ok) return { id, error: res.status }
  const buf = Buffer.from(await res.arrayBuffer())
  const dlMs = performance.now() - t0
  const ph = await fetch(preview, { method: "HEAD" })
  const previewBytes = Number(ph.headers.get("content-length") ?? 0)
  const meta = await sharp(buf).metadata()
  const variants: Record<string, { bytes: number; ms: number }> = {}
  for (const w of WIDTHS) {
    for (const q of [75, 85]) {
      const t = performance.now()
      const o = await sharp(buf).resize({ width: w, withoutEnlargement: true }).webp({ quality: q }).toBuffer()
      variants[`webp${w}q${q}`] = { bytes: o.length, ms: performance.now() - t }
    }
  }
  return { id, cleanedBytes: buf.length, width: meta.width, height: meta.height, channels: meta.channels, dlMs, previewBytes, variants }
}
async function worker() {
  while (next < rows.length) {
    const [id, c, p] = rows[next++]
    try { results.push(await one(id, c, p)) } catch (e) { results.push({ id, error: String(e) }) }
    if (results.length % 20 === 0) console.error(results.length)
  }
}
await Promise.all(Array.from({ length: pool }, worker))
writeFileSync(out, JSON.stringify(results))
