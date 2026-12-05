/**
 * Measure the page mask (packages/core/src/mask) on real pages without
 * looking at them. Use it after any change to the mask, before opening a
 * single masked copy: an unmasked page must never be shown to a model, and a
 * mask you just changed may not cover what it should.
 *
 *   npx tsx .claude/skills/diagnose/mask-check.mts [--raw] [--sheet <out.png>] <folder or image> [...]
 *
 * Every page is first made upright the way the pipeline does it (orient, then
 * clean); `--raw` skips that and masks the file as it is (sideways, tilted).
 * One line per page:
 *
 *   kind      masked, or TEXT-ONLY with the reason
 *   staves    staves covered
 *   cover%    share of the page under grey
 *   bands     music bands the pipeline's detectMusicRegions finds on the page
 *   visible%  share of the ink inside those bands that the mask leaves in view.
 *             A few percent is text between the staves (dynamics, labels). A
 *             page that jumps well above its neighbours has an uncovered staff.
 *   top8%     share of the ink in the top 8% of the page that is hidden: a
 *             high number means the header is being covered.
 *
 * The bands are only a stand-in for "where the music is": the detector misses
 * hairline staves (PDF renders, full scores) and takes a photo for music, so
 * read `visible%` per kind of page, not as a truth. `--sheet` also writes one
 * contact sheet of the masked pages, small (300 px a page). Open that only
 * when the numbers look right, and look at headers and edges.
 *
 * Fixture folders to run it on, in the private fixtures folder
 * (~/notegruva-fixtures, see test-support/private-fixtures.ts):
 * packages/core/src/{orient,clean,split,ocr}/fixtures and
 * packages/core/src/pipeline/stages/fixtures. On 2026-11-20: 52 pages, all
 * masked, none text-only, 2 to 5 s a page.
 *
 * Imports core's `dist/`: run `pnpm --filter "@notegruva/core..." build` first.
 * Do not run it beside the test suite: both are heavy, and core has tests
 * with a 5 s timeout that then fail.
 */
import { createRequire } from "node:module"
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { inkMap, maskSheetImage, stampPng } from "../../../packages/core/dist/mask/index.js"
import { detectMusicRegions } from "../../../packages/core/dist/pipeline/stages/extract-stage.js"
import { orient } from "../../../packages/core/dist/orient/index.js"
import { clean } from "../../../packages/core/dist/clean/index.js"

const require = createRequire(new URL("../../../packages/image/package.json", import.meta.url))
const sharp = require("sharp") as typeof import("sharp")

const args = process.argv.slice(2)
const raw = args.includes("--raw")
const sheetAt = args.indexOf("--sheet")
const sheetOut = sheetAt >= 0 ? args[sheetAt + 1] : undefined
const inputs = args.filter((a, i) => a !== "--raw" && a !== "--sheet" && (sheetAt < 0 || i !== sheetAt + 1))
if (inputs.length === 0) {
  console.error("usage: mask-check.mts [--raw] [--sheet <out.png>] <folder or image> [...]")
  process.exit(2)
}
const files = inputs.flatMap((input) =>
  statSync(input).isDirectory()
    ? readdirSync(input)
        .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
        .map((f) => path.join(input, f))
    : [input],
)

const COVER_GRAY = 190
const CELL = 300
const pct = (n: number, d: number): string => (d > 0 ? ((n / d) * 100).toFixed(1) : "-").padStart(6)
const cells: Buffer[] = []
let textOnly = 0

console.log(`${"file".padEnd(44)} kind    staves cover%  bands visible%  top8%     ms`)
for (const file of files) {
  const name = path.basename(file).slice(0, 43).padEnd(44)
  try {
    const source = readFileSync(file)
    const page = raw ? source : (await clean((await orient(source)).outputBuffer)).outputBuffer
    const started = Date.now()
    const result = await maskSheetImage(page)
    const ms = Date.now() - started
    if (sheetOut) {
      cells.push(
        await sharp(result.png)
          .resize({ width: CELL, height: Math.round(CELL * 1.42), fit: "contain", background: "#fff" })
          .png()
          .toBuffer(),
      )
    }
    if (result.kind !== "masked") {
      textOnly++
      console.log(`${name} TEXT-ONLY: ${result.reason}`)
      continue
    }
    const { width, height } = result
    const before = new Uint8Array(await sharp(page).resize(width, height, { fit: "fill" }).grayscale().raw().toBuffer())
    const after = new Uint8Array(await sharp(result.png).grayscale().raw().toBuffer())
    const regions = await detectMusicRegions(page)
    const inBand = new Uint8Array(height)
    for (const r of regions) {
      for (let y = Math.floor(r.topFrac * height); y < Math.min(height, Math.ceil(r.bottomFrac * height)); y++) inBand[y] = 1
    }
    const ink = inkMap(before, width, height, 0.85)
    let bandInk = 0
    let bandVisible = 0
    let topInk = 0
    let topHidden = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * width + x
        if (ink[at] === 0) continue
        const hidden = after[at] === COVER_GRAY && before[at] !== COVER_GRAY
        if (inBand[y] === 1) {
          bandInk++
          if (!hidden) bandVisible++
        }
        if (y < height * 0.08) {
          topInk++
          if (hidden) topHidden++
        }
      }
    }
    console.log(
      `${name} masked ${String(result.staves).padStart(6)} ${(result.coveredShare * 100).toFixed(1).padStart(6)} ${String(regions.length).padStart(6)}   ${pct(bandVisible, bandInk)} ${pct(topHidden, topInk)} ${String(ms).padStart(6)}`,
    )
  } catch (err) {
    console.log(`${name} ERROR ${err instanceof Error ? err.message : "Unknown error"}`)
  }
}
console.log(`\n${files.length} pages, ${textOnly} text-only`)

if (sheetOut && cells.length > 0) {
  const cols = 6
  const cellH = Math.round(CELL * 1.42)
  const sheet = await sharp({
    create: { width: cols * (CELL + 6), height: Math.ceil(cells.length / cols) * (cellH + 6), channels: 3, background: "#b33" },
  })
    .composite(cells.map((input, i) => ({ input, left: (i % cols) * (CELL + 6), top: Math.floor(i / cols) * (cellH + 6) })))
    .png()
    .toBuffer()
  // Made of masked pages only, so the sheet gets the mark too.
  writeFileSync(sheetOut, stampPng(sheet, "masked"))
  console.log(sheetOut)
}
