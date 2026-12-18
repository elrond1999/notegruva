/**
 * Read the margins of real pages the way the extract stage does today
 * (`readMarginLines`), print the order number `marginFingerprints` reads,
 * and optionally add the numbers to a saved batch replay so grouping can be
 * tried with them. Pages extracted before 2026-11-20 have no `marginLines`,
 * so this is how to see what the pass would read on them. Read-only: it only downloads the
 * cleaned images (bucket addresses, read with the app key by blob-read.mts).
 *
 *   # 1. the pages, as CSV: sort_order, file id, cleaned image URL
 *   .claude/skills/diagnose/prod-sql.sh --csv "select f.sort_order, f.id, f.cleaned_blob_url from files f join ingest_batch_documents d on d.id = f.batch_document_id where d.batch_id = '<batchId>' order by f.sort_order" > $D/pages.csv
 *   # 2. read the margins (runs Paddle locally, about 0.1 s a page; images cached in $D/clean/)
 *   npx tsx .claude/skills/diagnose/margin-orders.mts $D/pages.csv
 *   # 3. optional: add `order:<n>` to a `replay-batch-grouping.mts --save` file, then replay it with --load
 *   npx tsx .claude/skills/diagnose/margin-orders.mts $D/pages.csv --inject $D/batch.json $D/batch-orders.json
 *
 * `--text` also prints what OCR read in each strip that mentions the order
 * line, with emails masked: the line names the buyer, so do not paste it
 * anywhere that is kept.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { detectWithPaddle } from "../../../packages/ocr/src/index.js"
import { marginFingerprints } from "../../../packages/parser/src/index.js"
import { readMarginLines } from "../../../packages/core/src/pipeline/stages/margin-lines.js"
import { readBlob } from "./blob-read.mts"

const args = process.argv.slice(2)
const showText = args.includes("--text")
const injectAt = args.indexOf("--inject")
const [csvPath] = args.filter((a) => !a.startsWith("--"))
if (!csvPath) {
  console.error("usage: margin-orders.mts <pages.csv> [--text] [--inject <saved.json> <out.json>]")
  process.exit(2)
}
const cache = path.join(path.dirname(csvPath), "clean")
mkdirSync(cache, { recursive: true })

const rows = readFileSync(csvPath, "utf8").trim().split("\n").slice(1).map((l) => l.split(","))
const orders = new Map<string, string>()
const maskEmail = (s: string) => s.replace(/[\w.+-]+@[\w.-]+/g, "<email>")
for (const [sort, id, url] of rows) {
  const file = path.join(cache, `${id}.png`)
  if (!existsSync(file)) {
    const buf = await readBlob(url).catch((e: Error) => {
      console.error(`skip ${sort}: ${e.message}`)
      return null
    })
    if (!buf) continue
    writeFileSync(file, buf)
  }
  const margin = await readMarginLines(readFileSync(file), detectWithPaddle)
  const fingerprint = marginFingerprints(margin)[0]
  const order = fingerprint?.slice("order:".length)
  if (fingerprint) orders.set(id, fingerprint)
  const line = margin.map((l) => l.text).find((t) => /nummer|lisens|utskrift/i.test(t))
  if (order || line) console.log(`${sort}\t${id}\t${order ?? "(line seen, no number)"}${showText && line ? `\t${maskEmail(line)}` : ""}`)
}
const distinct = new Set([...orders.values()].map((fp) => fp.slice("order:".length)))
console.error(`${rows.length} pages, ${orders.size} with an order number, ${distinct.size} distinct: ${[...distinct].join(", ")}`)

if (injectAt >= 0) {
  const [savedPath, outPath] = args.slice(injectAt + 1, injectAt + 3)
  const saved = JSON.parse(readFileSync(savedPath, "utf8")) as {
    evidence: Array<{ pages: Array<{ id: string; fingerprints?: string[] }> }>
  }
  for (const doc of saved.evidence) {
    for (const page of doc.pages) {
      const fingerprint = orders.get(page.id)
      if (fingerprint) page.fingerprints = [...(page.fingerprints ?? []), fingerprint]
    }
  }
  writeFileSync(outPath, JSON.stringify(saved))
  console.error(`wrote ${outPath}`)
}
