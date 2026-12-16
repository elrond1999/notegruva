/**
 * How far page images lean, in degrees: for "the staff lines are not level".
 * Prints numbers only, so it is safe on unmasked pages.
 *
 *   npx tsx .claude/skills/diagnose/page-tilt.mts [--orient] [--turn 0|90|180|270] <image, folder or stored address> [...]
 *
 * Per page: `sweep`, the tilt the pipeline's own detector finds at 1600 px, and
 * `staves`, the median slope of the staves `detectStaves` finds (with their
 * lowest and highest, and how many). Positive means the lines fall to the right.
 * On a cleaned page that is the tilt left behind. The two are independent, so
 * trust a page where they agree. `staves` reads pages less than about 0.5° off
 * and is good to a few hundredths; on a page that leans more it finds few or no
 * staves, and there `sweep` (steps of 0.1°) is the number to use.
 *
 *   --orient  the files are original scans: turn each one the way orient would
 *             (the sweep and `skewCorrection`, no OCR), then measure what is
 *             left. Give --turn when the page lies on its side or upside down
 *             (`stage_runs` orient `result->>'correction'`).
 */
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import sharp from "../../../packages/core/node_modules/sharp/lib/index.js"
import { computeCropWithProfiles } from "../../../packages/core/src/clean/crop.ts"
import { detectSkew, type SkewResult } from "../../../packages/core/src/clean/detect-skew.ts"
import { skewCorrection } from "../../../packages/core/src/orient/skew-correction.ts"
import { detectStaves, STAFF_ANALYSIS_WIDTH } from "../../../packages/image/src/staves.ts"
import { isBucketAddress, readBlob } from "./blob-read.mts"

const args = process.argv.slice(2)
const orientAt = args.indexOf("--orient")
if (orientAt >= 0) args.splice(orientAt, 1)
const turnAt = args.indexOf("--turn")
const turn = turnAt >= 0 ? Number(args.splice(turnAt, 2)[1]) : 0
if (args.length === 0 || ![0, 90, 180, 270].includes(turn)) {
  console.error("usage: page-tilt.mts [--orient] [--turn 0|90|180|270] <image, folder or stored address> [...]")
  process.exit(2)
}

async function gray(buf: Buffer, width: number) {
  const { data, info } = await sharp(buf)
    .resize(width, undefined, { fit: "inside" })
    .grayscale()
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data), width: info.width, height: info.height }
}

async function sweep(buf: Buffer): Promise<SkewResult> {
  const g = await gray(buf, 1600)
  return detectSkew(g.data, g.width, g.height, computeCropWithProfiles(g.data, g.width, g.height).profiles)
}

/** Slope of every staff at least 30% of the page long, lowest first. */
async function staffSlopes(buf: Buffer): Promise<number[]> {
  const g = await gray(buf, STAFF_ANALYSIS_WIDTH)
  return detectStaves(g)
    .filter((s) => s.right - s.left > g.width * 0.3)
    .map((s) => {
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0
      for (let x = s.left; x <= s.right; x += 8) {
        const y = s.shift[x]
        n++; sx += x; sy += y; sxx += x * x; sxy += x * y
      }
      return (Math.atan((n * sxy - sx * sy) / (n * sxx - sx * sx)) * 180) / Math.PI
    })
    .sort((a, b) => a - b)
}

const inputs = args.flatMap((a) =>
  !isBucketAddress(a) && !/^https?:/.test(a) && statSync(a).isDirectory()
    ? readdirSync(a).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().map((f) => join(a, f))
    : [a],
)
const left: number[] = []
for (const input of inputs) {
  let buf = await readBlob(input)
  let note = ""
  if (orientAt >= 0) {
    const upright = turn ? await sharp(buf).rotate(turn).png().toBuffer() : buf
    const skew = skewCorrection(await sweep(upright), 0, "sheet")
    buf = await sharp(buf).rotate(turn + skew, { background: "#ffffff" }).png({ compressionLevel: 1 }).toBuffer()
    note = `turned ${skew}  `
  }
  const s = await sweep(buf)
  const slopes = await staffSlopes(buf)
  const median = slopes[Math.floor(slopes.length / 2)]
  left.push(Math.abs(slopes.length >= 3 ? median : s.angle))
  const staves = slopes.length
    ? `${median.toFixed(2)} (${slopes[0].toFixed(2)} to ${slopes[slopes.length - 1].toFixed(2)}, ${slopes.length} staves)`
    : "none found"
  console.log(`${input.split("/").pop()}  ${note}sweep ${s.fromVariance ? s.angle.toFixed(1) : "no peak"}  staves ${staves}`)
}
left.sort((a, b) => a - b)
const over = (t: number) => left.filter((v) => v > t).length
console.log(`${left.length} pages: median ${left[Math.floor(left.length / 2)].toFixed(2)}, worst ${left[left.length - 1].toFixed(2)}, over 0.1: ${over(0.1)}, over 0.3: ${over(0.3)}`)
