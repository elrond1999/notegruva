/**
 * Cut every short staff of a page into its own image, for run.sh.
 *
 * A staff is short when it covers under 60% of the page width: two staves that
 * share one row. homr finds both but reads only a bar or two from each, so they
 * are read from their own crops instead.
 *
 * Usage: npx tsx scripts/spike-homr/crop-short-staves.mts <outDir> <page.png>...
 * Prints one line per crop: <name>__<n> <staff index> <size> pixelBars=<n>[R]
 */
import { readFile } from "node:fs/promises"
import path from "node:path"
import sharp from "sharp"
import { analyzePage } from "../spike-director-score/detect.mts"

const [outDir, ...pages] = process.argv.slice(2)
for (const page of pages) {
  const buf = await readFile(page)
  const { layout } = await analyzePage(buf)
  const meta = await sharp(buf).metadata()
  const pageWidth = meta.width ?? 0
  const pageHeight = meta.height ?? 0
  const k = pageWidth / layout.width
  let n = 0
  for (const [index, staff] of layout.staves.entries()) {
    if (staff.right - staff.left > 0.6 * layout.width) continue
    const margin = 6 * staff.pitch
    const left = Math.max(0, Math.round((staff.left - 40) * k))
    const top = Math.max(0, Math.round((staff.top - margin) * k))
    const width = Math.min(pageWidth - left, Math.round((staff.right - staff.left + 80) * k))
    const height = Math.min(pageHeight - top, Math.round((staff.bottom - staff.top + 2 * margin) * k))
    const name = `${path.basename(page, ".png")}__${n++}`
    await sharp(buf).extract({ left, top, width, height }).png().toFile(path.join(outDir, `${name}.png`))
    const rest = staff.bars.some((b) => b.multiRest) ? "R" : ""
    console.log(name, index, `${width}x${height}`, `pixelBars=${staff.bars.length}${rest}`)
  }
}
