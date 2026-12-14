// Measure peak memory of each per-page worker step on one page image, the way
// processCleanedAndStore runs them: orient, clean, then staff count, final
// barline, rehearsal marks, extract. Read-only; no DB, no uploads.
//
//   cd packages/core && OCR_CONCURRENCY=1 env -u ANTHROPIC_API_KEY \
//     npx tsx ../../.claude/skills/diagnose/page-memory.mts <page.png> [<page2.png> ...] [options] [step ...]
//
// Steps: warm orient clean staff barline rehearsal extract (default: all, in
// that order). `warm` (always run) loads the PaddleOCR models first, so
// orient's number is the page and not the model load. orient and clean always
// run, since they feed the rest; a step not named is not reported.
//
// Options:
//   --cleaned          the input is already a cleaned page: skip orient + clean
//   --save-cleaned <f> write the cleaned page to <f> (feed it back with --cleaned
//                      to measure one step in a fresh process)
//   --type cover       image type for extract when --cleaned (default: sheet)
//   --parallel <n>     run whole pages n at a time, like drainQueue with n
//                      workers (set OCR_CONCURRENCY=n too), and print one line
//                      per batch instead of per step
//
// Several pages run one after another in one process, like a worker drain, so
// the later ones show what a page leaves behind for the next. Use different
// pages: ppu-paddle-ocr caches results by image bytes, so a repeat skips OCR.
//
// Use OCR_CONCURRENCY=1 like prod (fly.toml); the default 2 lets two OCR calls
// overlap. Per step it prints the peak RSS of this process, the RSS left when
// the step ends, and the peak RSS of child processes (tesseract), sampled with
// `ps`. On Linux the peak is the kernel's exact high-water mark (VmHWM, reset
// per step); elsewhere it is sampled every 20 ms and misses short spikes inside
// native calls. Prod runs Linux (glibc), so take final numbers there: see the
// diagnose skill, "Per-page memory peak", for the Docker recipe.
//
// Get a page with: npx tsx .claude/skills/diagnose/blob-get.mts "<files.raw_blob_url>" page.png
import { readFileSync, writeFileSync } from "node:fs"
import { execFile } from "node:child_process"
import { orient, countStaffSystems, detectFinalBarline, detectRehearsalMarks } from "../../../packages/core/src/orient/index.ts"
import { clean } from "../../../packages/core/src/clean/index.ts"
import { executeExtractStage } from "../../../packages/core/src/pipeline/stages/extract-stage.ts"
import type { ImageType } from "../../../packages/core/src/clean/types.ts"
// dist, not src: core imports @notegruva/ocr from dist, and the models must load
// into that same module instance. Run `pnpm -r --filter "./packages/**" build` first.
import { warmPaddleOcr } from "../../../packages/ocr/dist/index.js"

const STEPS = ["warm", "orient", "clean", "staff", "barline", "rehearsal", "extract"] as const
type Step = (typeof STEPS)[number]

const usage = "usage: page-memory.mts <page.png> [<page2.png> ...] [--cleaned] [--save-cleaned <f>] [--type cover] [--parallel <n>] [step ...]"
const args = process.argv.slice(2)
const inputs: string[] = []
let preCleaned = false
let saveCleaned: string | undefined
let imageType: ImageType = "sheet"
let parallel = 1
const wanted = new Set<Step>()
while (args.length > 0) {
  const a = args.shift()!
  if (a === "--cleaned") preCleaned = true
  else if (a === "--save-cleaned") saveCleaned = args.shift()
  else if (a === "--type") imageType = args.shift() === "cover" ? "cover" : "sheet"
  else if (a === "--parallel") parallel = Math.max(1, Number(args.shift()) || 1)
  else if ((STEPS as readonly string[]).includes(a)) wanted.add(a as Step)
  else if (!a.startsWith("--")) inputs.push(a)
  else {
    console.error(`unknown argument: ${a}`)
    process.exit(2)
  }
}
if (inputs.length === 0) {
  console.error(usage)
  process.exit(2)
}
const report = (s: Step) => parallel === 1 && (wanted.size === 0 || wanted.has(s))

const mb = (n: number) => `${Math.round(n / 1e6)} MB`

// This process. Linux: the kernel's high-water mark, exact, and reset by
// writing 5 to clear_refs. Elsewhere: sampled often, it is cheap.
function readHwm(): number | null {
  try {
    const m = readFileSync("/proc/self/status", "utf8").match(/^VmHWM:\s+(\d+) kB/m)
    return m ? Number(m[1]) * 1024 : null
  } catch {
    return null
  }
}
function resetHwm(): boolean {
  try {
    writeFileSync("/proc/self/clear_refs", "5")
    return true
  } catch {
    return false
  }
}
const exactPeak = readHwm() !== null && resetHwm()
let peak = 0
const sampler = setInterval(() => {
  const rss = process.memoryUsage().rss
  if (rss > peak) peak = rss
}, 20)

// Child processes (tesseract): sum the RSS of every descendant from `ps`.
let childPeak = 0
let childSampling = false
function sampleChildren(): void {
  if (childSampling) return
  childSampling = true
  const ps = execFile("ps", ["-A", "-o", "pid=,ppid=,rss="], (err, out) => {
    childSampling = false
    if (err) return
    const rows = out.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number))
    const kids = new Map<number, number[]>()
    const rssOf = new Map<number, number>()
    for (const [pid, ppid, rss] of rows) {
      rssOf.set(pid, rss * 1024)
      kids.set(ppid, [...(kids.get(ppid) ?? []), pid])
    }
    let total = 0
    const stack = [...(kids.get(process.pid) ?? [])]
    while (stack.length > 0) {
      const pid = stack.pop()!
      if (pid === ps.pid) continue // ps itself
      total += rssOf.get(pid) ?? 0
      stack.push(...(kids.get(pid) ?? []))
    }
    if (total > childPeak) childPeak = total
  })
}
const childSampler = setInterval(sampleChildren, 100)

async function measure<T>(label: string, print: boolean, fn: () => Promise<T>): Promise<T> {
  const before = process.memoryUsage().rss
  peak = before
  if (exactPeak) resetHwm()
  childPeak = 0
  const t0 = Date.now()
  try {
    return await fn()
  } finally {
    if (print) {
      const after = process.memoryUsage().rss
      if (exactPeak) peak = Math.max(peak, readHwm() ?? 0)
      const kids = childPeak > 0 ? `, children peak ${mb(childPeak)}` : ""
      console.log(
        `${label.padEnd(9)} ${String(Date.now() - t0).padStart(6)} ms  peak ${mb(peak)} (+${mb(peak - before)})  after ${mb(after)}${kids}`,
      )
    }
  }
}

// In --parallel mode the batch is measured as a whole, so the steps stay quiet.
const step = <T>(name: Step, fn: () => Promise<T>): Promise<T> =>
  parallel === 1 ? measure(name, report(name), fn) : fn()

async function runPage(file: string): Promise<void> {
  const buf = readFileSync(file)
  let cleaned = buf
  let type = imageType
  if (!preCleaned) {
    const o = await step("orient", () => orient(buf, {}))
    const c = await step("clean", () => clean(o.outputBuffer, { detectRehearsalMarks: false, context: {} }))
    cleaned = c.outputBuffer
    type = o.analysis.imageType
    if (saveCleaned && inputs.length === 1) writeFileSync(saveCleaned, cleaned)
  }
  const all = parallel > 1 || wanted.size === 0
  if (all || wanted.has("staff")) await step("staff", () => countStaffSystems(cleaned))
  if (all || wanted.has("barline")) await step("barline", () => detectFinalBarline(cleaned))
  if (all || wanted.has("rehearsal")) await step("rehearsal", () => detectRehearsalMarks(cleaned, {}))
  if (all || wanted.has("extract")) {
    await step("extract", () => executeExtractStage({ cleanedBuffer: cleaned, imageType: type, context: {} }))
  }
}

console.log(
  `start rss ${mb(process.memoryUsage().rss)}  OCR_CONCURRENCY=${process.env.OCR_CONCURRENCY ?? "(default 2)"}  peak: ${exactPeak ? "VmHWM (exact)" : "sampled"}`,
)
// Always load the models first, so orient's number is the page, not the load.
await measure("warm", parallel > 1 || wanted.size === 0 || wanted.has("warm"), () => warmPaddleOcr())

const t0 = Date.now()
for (let i = 0; i < inputs.length; i += parallel) {
  const batch = inputs.slice(i, i + parallel)
  if (parallel > 1) {
    await measure(`batch ${i / parallel + 1}`, true, () => Promise.all(batch.map(runPage)))
  } else {
    if (inputs.length > 1) console.log(`-- ${batch[0]}`)
    await runPage(batch[0])
  }
}
if (inputs.length > 1) console.log(`${inputs.length} pages in ${Date.now() - t0} ms`)

const m = process.memoryUsage()
console.log(`end rss ${mb(m.rss)}  heapUsed ${mb(m.heapUsed)}  external ${mb(m.external)}  arrayBuffers ${mb(m.arrayBuffers)}`)
clearInterval(sampler)
clearInterval(childSampler)
