/**
 * Numbers for the outer rows and columns of page images, at the 800 px width
 * clean analyses at: per row (or column) the share of ink pixels and the mean
 * brightness. For scanner edge lines, shadows and other leftovers at the page
 * edge. Prints numbers only, so it is safe on unmasked pages.
 *
 *   npx tsx .claude/skills/diagnose/edge-profile.mts [--edge bottom|top|left|right] [--depth 60] [--all] <image or URL> [...]
 *
 * Default: one line per image with the runs of "busy" rows (ink share > 2 %)
 * within --depth of the edge, as `offset-from-edge x thickness @ peak ink share`.
 * --all prints every row.
 */
import { readFileSync } from "node:fs"
import sharp from "../../../packages/core/node_modules/sharp/lib/index.js"

const args = process.argv.slice(2)
function flag(name: string): string | undefined {
  const at = args.indexOf(`--${name}`)
  if (at < 0) return undefined
  return args.splice(at, 2)[1]
}
const edge = flag("edge") ?? "bottom"
const depth = Number(flag("depth") ?? 60)
const allAt = args.indexOf("--all")
const all = allAt >= 0
if (all) args.splice(allAt, 1)

for (const input of args) {
  const buf = /^https?:/.test(input)
    ? Buffer.from(await (await fetch(input)).arrayBuffer())
    : readFileSync(input)
  const meta = await sharp(buf).metadata()
  const scale = Math.min(1, 800 / (meta.width ?? 1))
  const w = Math.round((meta.width ?? 1) * scale)
  const h = Math.round((meta.height ?? 1) * scale)
  const { data } = await sharp(buf).resize(w, h, { fit: "fill" }).grayscale().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true })
  const horizontal = edge === "top" || edge === "bottom"
  const span = horizontal ? h : w
  const across = horizontal ? w : h
  const rows: { ink: number; mean: number }[] = []
  for (let i = 0; i < Math.min(depth, span); i++) {
    const pos = edge === "bottom" || edge === "right" ? span - 1 - i : i
    let ink = 0
    let sum = 0
    for (let j = 0; j < across; j++) {
      const v = horizontal ? data[pos * w + j] : data[j * w + pos]
      sum += v
      if (v < 200) ink++
    }
    rows.push({ ink: ink / across, mean: sum / across })
  }
  const name = input.split("/").pop()
  if (all) {
    console.log(`${name} ${w}x${h} ${edge}`)
    rows.forEach((r, i) => console.log(`  ${String(i).padStart(3)} ink ${r.ink.toFixed(3)} mean ${r.mean.toFixed(0)}`))
    continue
  }
  const runs: string[] = []
  let start = -1
  let peak = 0
  rows.forEach((r, i) => {
    if (r.ink > 0.02) {
      if (start < 0) { start = i; peak = 0 }
      peak = Math.max(peak, r.ink)
    } else if (start >= 0) {
      runs.push(`${start}x${i - start}@${peak.toFixed(2)}`)
      start = -1
    }
  })
  if (start >= 0) runs.push(`${start}x${rows.length - start}@${peak.toFixed(2)}+`)
  console.log(`${name} ${w}x${h} ${edge}: ${runs.join(" ") || "-"}`)
}
