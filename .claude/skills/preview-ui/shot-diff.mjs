// Compare two folders of story screenshots (from shot.mjs) and list the stories
// that look different, so a change to shared CSS or a shared component can be
// checked against every story, not only the ones you thought of. Run from
// apps/web (sharp is installed there):
//
//   node ../../.claude/skills/preview-ui/shot-diff.mjs <before-dir> <after-dir> [--min-px <n>]
//
// A story is listed when at least --min-px of its pixels changed (default 1: any
// change). Shoot both runs with shot.mjs --still: then a story that did not change
// gives the same pixels, and a one-word restyle already counts a few hundred.
// Different image sizes, and shots in only one folder, are listed too. Exit code 1
// when anything is listed.
import { existsSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"

const sharp = createRequire(`${process.cwd()}/`)("sharp")

const argv = process.argv.slice(2)
const at = argv.indexOf("--min-px")
const minPx = at === -1 ? 1 : Number(argv[at + 1])
if (!Number.isInteger(minPx) || minPx < 1) {
  console.error("--min-px takes a whole number of pixels, 1 or more")
  process.exit(2)
}
const [before, after] = argv.filter((a, i) => !a.startsWith("--") && (at === -1 || i !== at + 1))
if (!before || !after) {
  console.error("usage: shot-diff.mjs <before-dir> <after-dir> [--min-px <n>]")
  process.exit(2)
}

const pngs = (dir) => readdirSync(dir).filter((f) => f.endsWith(".png"))
const rows = []
for (const f of pngs(after)) if (!existsSync(`${before}/${f}`)) rows.push([Infinity, f, "only in after"])
let same = 0
for (const f of pngs(before)) {
  if (!existsSync(`${after}/${f}`)) {
    rows.push([Infinity, f, "only in before"])
    continue
  }
  const [a, b] = await Promise.all(
    [before, after].map((d) => sharp(`${d}/${f}`).raw().toBuffer({ resolveWithObject: true })),
  )
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    rows.push([Infinity, f, `size ${a.info.width}x${a.info.height} -> ${b.info.width}x${b.info.height}`])
    continue
  }
  const ch = a.info.channels
  let changed = 0
  for (let i = 0; i < a.data.length; i += ch) {
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2])
    if (d > 30) changed++
  }
  if (changed >= minPx) rows.push([changed, f, `${changed} px changed`])
  else same++
}

rows.sort((x, y) => y[0] - x[0])
for (const [, f, why] of rows) console.log(`${f}  ${why}`)
console.log(`${same} the same, ${rows.length} different (at least ${minPx} px)`)
process.exit(rows.length ? 1 : 0)
