#!/usr/bin/env node
// Summarize a V8 .cpuprofile: top self time and top inclusive time per function.
// Usage: node cpuprofile-top.mjs <file.cpuprofile> [count=15] [inclusive-filter-regex]
import { readFileSync } from "node:fs"

const [file, countArg, filterArg] = process.argv.slice(2)
if (!file) {
  console.error("usage: node cpuprofile-top.mjs <file.cpuprofile> [count] [filter-regex]")
  process.exit(1)
}
const count = Number(countArg ?? 15)
const filter = new RegExp(filterArg ?? "dist/|src/")
const p = JSON.parse(readFileSync(file, "utf8"))
const time = {}
p.samples.forEach((s, i) => (time[s] = (time[s] ?? 0) + (p.timeDeltas[i] ?? 0)))
const byId = new Map(p.nodes.map((n) => [n.id, n]))
const parent = new Map()
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
const name = (f) => `${f.functionName || "(anon)"} ${f.url.split("/").slice(-2).join("/")}`
const self = {}
const incl = {}
for (const n of p.nodes) {
  const t = time[n.id] ?? 0
  if (!t) continue
  const k = name(n.callFrame)
  self[k] = (self[k] ?? 0) + t
  const seen = new Set()
  for (let cur = n.id; cur; cur = parent.get(cur)) {
    const kk = name(byId.get(cur).callFrame)
    if (seen.has(kk)) continue
    seen.add(kk)
    incl[kk] = (incl[kk] ?? 0) + t
  }
}
const top = (o) =>
  Object.entries(o)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([k, v]) => `${String(Math.round(v / 1000)).padStart(6)} ms  ${k}`)
    .join("\n")
console.log("SELF\n" + top(self))
console.log(`\nINCLUSIVE (matching ${filter}, node_modules left out)`)
console.log(top(Object.fromEntries(Object.entries(incl).filter(([k]) => filter.test(k) && !k.includes("node_modules")))))
