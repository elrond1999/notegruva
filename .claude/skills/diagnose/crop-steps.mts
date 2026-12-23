/**
 * Which step of the crop cut something off a page? Runs the usual crop path of
 * `clean()` (crop.ts, then edge lines, bleed, shadow) one step at a time on a
 * scan as it came in, and prints the box after each. Numbers only: no image is
 * written or shown. No database.
 *
 *   npx tsx .claude/skills/diagnose/crop-steps.mts <page image> [...]
 *
 * Give it source pages (`fetch-source-page.mts`, or `pdfimages -j` on a source
 * PDF you already have), not a stored page: that one is cropped already. A
 * stored page was straightened first, so a header near a limit can go the
 * other way there. `header ink` is the most ink in one row of the first band of
 * print, which `detectBleed` compares with 4% of the width (32 px).
 * `faint path possible` means `clean()` may take the faint-scan crop instead.
 */
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { computeCropWithProfiles } from "../../../packages/core/src/clean/crop.js"
import { detectBleed } from "../../../packages/core/src/clean/detect-bleed.js"
import { trimEdgeLines } from "../../../packages/core/src/clean/detect-edge-line.js"
import { trimShadowEdges } from "../../../packages/core/src/clean/detect-shadow.js"
import { ANALYSIS_WIDTH, scanCorrection } from "../../../packages/core/src/clean/scan.js"
import type { CropBox } from "../../../packages/core/src/clean/types.js"

const image = join(dirname(fileURLToPath(import.meta.url)), "../../../packages/image/package.json")
const sharp = createRequire(image)("sharp") as typeof import("sharp")

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error("usage: crop-steps.mts <page image> [...]")
  process.exit(2)
}

const box = (c: CropBox) => `top ${c.top} bottom ${c.top + c.height} left ${c.left} right ${c.left + c.width}`

/** Most ink in one row of the first band of print, scanning from the top. */
function firstBandInk(gray: Uint8Array, w: number, h: number): number {
  let peak = 0
  for (let y = 0; y < h; y++) {
    let ink = 0
    for (let x = 0; x < w; x++) if (gray[y * w + x] < 200) ink++
    if (ink >= 5) peak = Math.max(peak, ink)
    else if (peak > 0) return peak
  }
  return peak
}

for (const file of files) {
  const meta = await sharp(file).metadata()
  const w = Math.min(ANALYSIS_WIDTH, meta.width ?? 0)
  const h = Math.round(((meta.height ?? 0) * w) / (meta.width ?? 1))
  const data = await sharp(file).resize(w, h, { fit: "fill" }).grayscale().toColourspace("b-w").raw().toBuffer()
  const gray = new Uint8Array(data.buffer, data.byteOffset, data.length)
  const { crop } = computeCropWithProfiles(gray, w, h)
  const lines = trimEdgeLines(gray, w, h, crop)
  const bleed = detectBleed(gray, w, h, lines)
  const shadow = trimShadowEdges(gray, w, h, bleed.crop)
  console.log(`${file}  (${w} x ${h}, header ink ${firstBandInk(gray, w, h)}, faint path possible: ${scanCorrection(gray, w, h) !== null})`)
  let before = ""
  for (const [step, c] of [["crop", crop], ["edge lines", lines], ["bleed", bleed.crop], ["shadow", shadow]] as const) {
    const now = box(c)
    console.log(`  ${step.padEnd(11)} ${now === before ? "same" : now}`)
    before = now
  }
}
