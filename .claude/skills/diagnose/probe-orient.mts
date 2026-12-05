// Run the orient stage's quarter-turn checks on page images and print what each
// one says, to find why a page was left sideways. Pure pixel work: no OCR, no
// network, no DB.
//
//   npx tsx .claude/skills/diagnose/probe-orient.mts [--bands] [--whole] <page.png> ...
//
// Feed it orient's real input (fetch-source-page.mts), not the `raw/` blob.
// Per page: the colour-based image type, the staff count as scanned and turned
// 90 degrees (on the content crop and along the page's tilt, as orient counts), whether orient would call it a cover (fewer than 3 staves both
// ways, which skips the quarter-turn), the coarse verdict and the content crop.
//   --bands  also list every ink region of the turned page at both analysis
//            widths (height, ink bands inside, widest row as a share of the
//            image width), the inputs to the staff test in staff-count.ts
//   --whole  count on the whole image with no tilt handling, as orient did
//            before 2026-11-12 (to see whether a page was hit by that)
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import path from "node:path"
import { countStaffSystems } from "../../../packages/core/src/orient/staff-count.ts"
import { cutToContent } from "../../../packages/core/src/orient/index.ts"
import { detectImageType } from "../../../packages/core/src/clean/detect-type.ts"
import { computeCropWithProfiles } from "../../../packages/core/src/clean/crop.ts"
import { detectOrientationWithProfiles } from "../../../packages/core/src/clean/detect-orient.ts"
import { projectionProfile } from "../../../packages/image/src/index.ts"

const require = createRequire(path.resolve(import.meta.dirname, "../../../packages/core/package.json"))
const sharp = require("sharp") as typeof import("sharp")

const args = process.argv.slice(2)
const showBands = args.includes("--bands")
const whole = args.includes("--whole")
const files = args.filter((a) => !a.startsWith("--"))
if (files.length === 0) {
  console.error("usage: probe-orient.mts [--bands] [--whole] <page.png> ...")
  process.exit(2)
}

interface Band {
  top: number
  bottom: number
}

async function grayAt(buf: Buffer, width: number) {
  const meta = await sharp(buf).metadata()
  const scale = Math.min(1, width / (meta.width ?? 1))
  const w = Math.round((meta.width ?? 0) * scale)
  const h = Math.round((meta.height ?? 0) * scale)
  const data = await sharp(buf).resize(w, h, { fit: "fill" }).grayscale().toColourspace("b-w").raw().toBuffer()
  return { gray: new Uint8Array(data.buffer, data.byteOffset, data.length), w, h, scale }
}

async function contentCrop(buf: Buffer): Promise<Buffer> {
  const { gray, w, h, scale } = await grayAt(buf, 800)
  const { crop } = computeCropWithProfiles(gray, w, h)
  const meta = await sharp(buf).metadata()
  return cutToContent(buf, meta.width ?? 0, meta.height ?? 0, crop, scale)
}

// Same constants as staff-count.ts (ink threshold 200, 5% row, merge gap 15).
// Rows are read straight (tilt 0), so on a tilted page this shows the smear.
async function printBands(buf: Buffer) {
  for (const width of [800, 1600]) {
    const { gray, w, h } = await grayAt(buf, width)
    const profile = projectionProfile(gray, w, h, 0, 200)
    const bands: Band[] = []
    let start = -1
    for (let y = 0; y <= h; y++) {
      const ink = y < h && profile[y] > w * 0.05
      if (ink && start < 0) start = y
      else if (!ink && start >= 0) {
        bands.push({ top: start, bottom: y })
        start = -1
      }
    }
    const merged: Band[] = []
    for (const b of bands) {
      const prev = merged[merged.length - 1]
      if (prev && b.top - prev.bottom < 15) prev.bottom = b.bottom
      else merged.push({ ...b })
    }
    console.log(`  turned 90, ${w}x${h}: staff needs height >= 20 and (bands >= 3 or widest row >= 0.40)`)
    for (const r of merged) {
      const n = bands.filter((b) => b.top >= r.top && b.bottom <= r.bottom).length
      let max = 0
      for (let y = r.top; y < r.bottom; y++) max = Math.max(max, profile[y])
      console.log(`    y ${r.top}-${r.bottom}  height ${r.bottom - r.top}  bands ${n}  widest row ${(max / w).toFixed(2)}`)
    }
  }
}

for (const file of files) {
  const buf: Buffer = readFileSync(file)
  const sheet = whole ? buf : await contentCrop(buf)
  const turned = await sharp(sheet).rotate(90, { background: "#ffffff" }).png().toBuffer()
  const meta = await sharp(buf).metadata()
  const { gray, w, h } = await grayAt(buf, 800)
  const rgb = await sharp(buf).resize(w, h, { fit: "fill" }).removeAlpha().raw().toBuffer()
  const colourType = detectImageType(new Uint8Array(rgb.buffer, rgb.byteOffset, rgb.length), w, h)
  const options = { tiltTolerant: !whole }
  const [asScanned, turned90] = await Promise.all([
    countStaffSystems(sheet, options),
    countStaffSystems(turned, options),
  ])
  const { crop, profiles } = computeCropWithProfiles(gray, w, h)
  const coarse = detectOrientationWithProfiles(gray, w, h, profiles, crop)
  const cover = colourType === "cover" || Math.max(asScanned, turned90) < 3
  const turnKept = turned90 >= 3 && turned90 >= 2 * Math.max(1, asScanned)
  console.log(
    `${path.basename(file)}  ${meta.width}x${meta.height}  type ${colourType}  staves ${asScanned} as scanned, ${turned90} turned 90` +
      `  coarse ${coarse}  crop@800 ${JSON.stringify(crop)}`,
  )
  console.log(
    cover
      ? "  -> orient calls it a cover: the quarter-turn is skipped, only the OCR sideways probe can still turn it"
      : coarse === 90 || coarse === 270
        ? turnKept
          ? `  -> turned ${coarse}`
          : "  -> coarse turn dropped by the staff sanity check"
        : "  -> no quarter-turn",
  )
  if (showBands) await printBands(turned)
}
