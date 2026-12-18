/**
 * Contact sheet of page previews: many pages on one image, a caption on each.
 * Every page is masked first (staves covered, see mask-page.mts), so the sheet
 * may be opened by an agent.
 *
 *   npx tsx .claude/skills/diagnose/contact-sheet.mts <csv> <outPrefix> [cols] [cellWidth] [topFraction]
 *
 * csv: a header row, then id, sort_order, created, category, label, preview_url
 * (no commas inside a value). topFraction below 1 keeps only the top part of
 * each page (headers). Writes <outPrefix>-1.png, -2.png, ... with 12 pages
 * each, and caches the masked pages in img/ beside the csv. The unmasked
 * download is never written to disk.
 *
 * It imports core's `dist/`: run `pnpm --filter "@notegruva/core..." build`
 * first in a fresh worktree.
 */
import { createRequire } from "node:module"
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { maskSheetImage, stampPng } from "../../../packages/core/dist/mask/index.js"
import { readBlob } from "./blob-read.mts"

const require = createRequire(new URL("../../../packages/image/package.json", import.meta.url))
const sharp = require("sharp") as typeof import("sharp")

const [csvPath, outPrefix, colsArg, widthArg, topArg] = process.argv.slice(2)
if (!csvPath || !outPrefix) {
  console.error("usage: contact-sheet.mts <csv> <outPrefix> [cols] [cellWidth] [topFraction]")
  process.exit(1)
}
const cols = Number(colsArg ?? 4)
const cellW = Number(widthArg ?? 480)
const top = Number(topArg ?? 1)
const CAPTION_H = 26
const GAP = 6

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const rows = readFileSync(csvPath, "utf8")
  .trim()
  .split("\n")
  .slice(1)
  .map((l) => l.split(","))
const cache = path.join(path.dirname(csvPath), "img")
mkdirSync(cache, { recursive: true })

const cells: Array<{ buf: Buffer; h: number }> = []
for (const [id, sort, created, category, label, url] of rows) {
  const file = path.join(cache, `${id}.masked.png`)
  if (!existsSync(file)) {
    const page = await readBlob(url).catch((e: Error) => {
      console.error(`skip ${sort}: ${e.message}`)
      return null
    })
    if (!page) continue
    const masked = await maskSheetImage(page)
    if (masked.kind !== "masked") console.error(`${sort}: text only (${masked.reason})`)
    writeFileSync(file, masked.png)
  }
  const meta = await sharp(file).metadata()
  const srcH = Math.round((meta.height ?? 0) * top)
  const img = await sharp(file)
    .extract({ left: 0, top: 0, width: meta.width ?? 0, height: srcH })
    .resize({ width: cellW })
    .png()
    .toBuffer()
  const h = (await sharp(img).metadata()).height ?? 0
  const text = escapeXml(`${sort} | ${created} | ${category} | ${label}`)
  const svg = Buffer.from(
    `<svg width="${cellW}" height="${CAPTION_H}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#c00"/><text x="6" y="19" font-family="Helvetica" font-size="17" fill="#fff">${text}</text></svg>`,
  )
  const cell = await sharp({
    create: { width: cellW, height: h + CAPTION_H, channels: 3, background: "#fff" },
  })
    .composite([
      { input: svg, top: 0, left: 0 },
      { input: img, top: CAPTION_H, left: 0 },
    ])
    .png()
    .toBuffer()
  cells.push({ buf: cell, h: h + CAPTION_H })
}

const perSheet = cols * Math.ceil(12 / cols)
for (let s = 0; s * perSheet < cells.length; s++) {
  const part = cells.slice(s * perSheet, (s + 1) * perSheet)
  const rowH: number[] = []
  part.forEach((c, i) => {
    const r = Math.floor(i / cols)
    rowH[r] = Math.max(rowH[r] ?? 0, c.h)
  })
  const totalH = rowH.reduce((a, b) => a + b + GAP, 0)
  const comp = part.map((c, i) => {
    const r = Math.floor(i / cols)
    const y = rowH.slice(0, r).reduce((a, b) => a + b + GAP, 0)
    return { input: c.buf, left: (i % cols) * (cellW + GAP), top: y }
  })
  const out = `${outPrefix}-${s + 1}.png`
  const sheet = await sharp({
    create: { width: cols * (cellW + GAP), height: totalH, channels: 3, background: "#888" },
  })
    .composite(comp)
    .png()
    .toBuffer()
  // Made of masked pages only, so the sheet gets the mark too.
  writeFileSync(out, stampPng(sheet, "masked"))
  console.log(out)
}
