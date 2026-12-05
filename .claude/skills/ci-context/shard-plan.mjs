// Show which test files vitest's `--shard=i/n` gives each CI job, the same way
// vitest 4 does it (sha1 of "/" + path relative to the package root, sorted, sliced).
// `vitest list --shard` ignores the flag, so this is the way to check balance.
//
// Usage: node .claude/skills/ci-context/shard-plan.mjs <package-dir> [shards=3] [--match=<text>] [file=seconds ...]
// e.g.   node .claude/skills/ci-context/shard-plan.mjs packages/core 2 --match=.pixel. orient.pixel.test.ts=138 split.pixel.test.ts=70
// Durations come from ci-timings.sh; files without one count as 0s.
import { createHash } from "node:crypto"
import { readdirSync } from "node:fs"
import { join, relative } from "node:path"

// `--match=<text>` keeps only the files with that text in the path, like the
// filter in `vitest run .pixel.`: vitest filters first and shards what is left.
const args = process.argv.slice(2)
const match = args.find((a) => a.startsWith("--match="))?.slice("--match=".length)
const [dir, shardsArg = "3", ...timeArgs] = args.filter((a) => !a.startsWith("--match="))
if (!dir) throw new Error("usage: shard-plan.mjs <package-dir> [shards] [--match=<text>] [file=seconds ...]")
const shards = Number(shardsArg)
const times = new Map(timeArgs.map((a) => a.split("=")).map(([f, s]) => [f, Number(s)]))

function walk(d) {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.name === "node_modules" || e.name === "dist" ? [] :
    e.isDirectory() ? walk(join(d, e.name)) :
    /\.test\.tsx?$/.test(e.name) ? [join(d, e.name)] : [])
}

const files = walk(dir)
  .map((f) => "/" + relative(dir, f))
  .filter((f) => !match || f.includes(match))
  .map((f) => ({ f, h: createHash("sha1").update(f).digest("hex") }))
  .sort((a, b) => (a.h < b.h ? -1 : a.h > b.h ? 1 : 0))
  .map((x) => x.f)

function range(n, i, c) {
  const base = Math.floor(n / c), rest = n % c
  if (rest >= i) return [(base + 1) * (i - 1), (base + 1) * i]
  const start = rest * (base + 1) + (i - rest - 1) * base
  return [start, start + base]
}

const seconds = (f) => times.get(f.split("/").pop()) ?? 0
for (let i = 1; i <= shards; i++) {
  const [s, e] = range(files.length, i, shards)
  const part = files.slice(s, e)
  const total = part.reduce((a, f) => a + seconds(f), 0)
  const slow = part.filter((f) => seconds(f) > 0).map((f) => `${f.split("/").pop()} ${seconds(f)}s`)
  console.log(`shard ${i}/${shards}: ${part.length} files, ${total}s known${slow.length ? ` (${slow.join(", ")})` : ""}`)
}
