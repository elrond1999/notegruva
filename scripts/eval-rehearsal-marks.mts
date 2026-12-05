/**
 * Rehearsal-mark detection eval: 12 prod pages (Oct 2026) with visually
 * verified ground truth. The earlier Loch Lomond eval set was deleted from
 * prod, so its pages no longer exist.
 *
 * - Et lys imot mørketida (5 parts): boxed A to F, easy positives.
 * - A Christmas Suite tenor sax workbook: boxed A and B (each twice).
 * - 6 pages with NO rehearsal letters, only boxed bar numbers (Spider-Man,
 *   Christmas Suite cornet, In The Bleak Midwinter) or a lone instrument
 *   initial ("E"). Haiku 4.5 invented letters on 4 of these in prod
 *   (ABC, GHI, E, S): this is the false-positive guard.
 *
 * Only MODE=local runs since 2026-11-20: the other two send real pages to a
 * model vendor, which the licence does not allow. They are described here as
 * the record of how the baselines were measured.
 *
 * Modes (env MODE):
 *   local (default) — `detectRehearsalMarksLocal`, the free pixel+OCR path.
 *     No API key needed. This is the production primary. Baseline 10/12
 *     (Oct 2026): it misses the tuba page's E and finds nothing on the
 *     workbook page; don't let it drop below that.
 *   vlm — `detectRehearsalMarksWithVision` through the real banding path.
 *     Needs the provider's API key; mind org rate limits (GAP_MS).
 *     Haiku 5.5 baseline: 24/24 (REPS=2).
 *   single-shot — one full-resolution image straight to the provider,
 *     bypassing banding. The experiment that decides whether a provider
 *     needs banding at all (per docs/spec.md). Haiku 5.5: 34/36 (REPS=3),
 *     missing the workbook's mid-system B twice, so banding stays on.
 *
 * Usage:
 *   pnpm --filter @notegruva/core exec tsx ../../scripts/eval-rehearsal-marks.mts
 *   MODE=vlm ANTHROPIC_API_KEY=... pnpm --filter @notegruva/core exec tsx ../../scripts/eval-rehearsal-marks.mts
 *   MODE=single-shot VLM_PROVIDER=gemini GEMINI_API_KEY=... REPS=2 GAP_MS=13000 ...
 *
 * Pages are fetched from their public cleaned-blob URLs on first run and
 * cached in data/eval-pages/. A 403 there means the page was deleted from
 * prod (the bucket answers 403, not 404, for missing keys): replace it.
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  detectRehearsalMarksWithVision,
  parseRehearsalReply,
  REHEARSAL_PROMPT,
} from "../packages/core/src/vlm-tasks/index.js"
import { detectRehearsalMarksLocal } from "../packages/core/src/orient/rehearsal-local.js"
import { getVlmProvider } from "../packages/vlm/src/index.js"

const CACHE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../data/eval-pages")
const BLOB_BASE = "https://notegruva.s3.eu-west-1.amazonaws.com/production/cleaned"

interface EvalPage {
  id: string
  label: string
  truth: string[]
}

const PAGES: EvalPage[] = [
  { id: "_isWX_ZXkx_qcUU1NqDU5", label: "Et lys trumpet 1", truth: [..."ABCDEF"] },
  { id: "DM8wYR29cxu1iIMgfYIr2", label: "Et lys bells (sparse page)", truth: [..."ABCDEF"] },
  { id: "esadyyLqOq1RVkvnYl936", label: "Et lys bassoon", truth: [..."ABCDEF"] },
  { id: "-N8CHBeUu_-O9qiJA0nKO", label: "Et lys clarinet 3", truth: [..."ABCDEF"] },
  // The local detector misses E on this page (prod stored ABCDF).
  { id: "m4MEnQVhdTY9Zj3trgsNH", label: "Et lys tuba", truth: [..."ABCDEF"] },
  { id: "RME18R4U-IwFlnIJayT9C", label: "Christmas Suite tenor sax workbook", truth: [..."AB"] },
  // No rehearsal letters: boxed numbers are bar numbers, not letters.
  { id: "YbAZtLvJCsZhLHlQV6G0-", label: "Spider-Man bassoon (none)", truth: [] },
  { id: "IgKzP_LmgQxRjppqAiUbA", label: "Spider-Man electric bass (none)", truth: [] },
  { id: "qY1lLFIL_8DGJOEqXUkT4", label: "Spider-Man clarinet 2 (none)", truth: [] },
  // A bare "E" (cropped instrument name) sits top-left; it is not a mark.
  { id: "-Om9slhjmQxLuL3qgC18P", label: "Spider-Man E part (none)", truth: [] },
  { id: "O38BVkXj89ck8b8KDRDvM", label: "Christmas Suite cornet 1 (none)", truth: [] },
  { id: "0ke8RI8Spuu1hce4-Zal6", label: "Bleak Midwinter tuba (none)", truth: [] },
]

const MODE = process.env.MODE ?? "local"
if (MODE !== "local") {
  // Sheet music is licensed and must not be sent to an AI model vendor (owner
  // rule, 2026-11-20), and these are real pages. The model modes below are
  // kept as a record of how the baselines in the header were measured.
  console.error(`MODE=${MODE} sends real pages to a model vendor. That is not allowed any more. Only MODE=local runs.`)
  process.exit(1)
}
const REPS = Number(process.env.REPS ?? (MODE === "local" ? 1 : 2))
const GAP_MS = Number(process.env.GAP_MS ?? (MODE === "local" ? 0 : 8000))

async function detect(buf: Buffer): Promise<string[] | null> {
  if (MODE === "local") {
    const marks = await detectRehearsalMarksLocal(buf)
    return marks.map((m) => m.letter)
  }
  if (MODE === "vlm") return detectRehearsalMarksWithVision(buf)
  if (MODE === "single-shot") {
    const provider = getVlmProvider()
    if (!provider.available()) return null
    const reply = await provider.transcribe({ image: buf, prompt: REHEARSAL_PROMPT, maxTokens: 256 })
    return parseRehearsalReply(reply)
  }
  throw new Error(`unknown MODE: ${MODE}`)
}

async function loadPage(id: string): Promise<Buffer> {
  const path = join(CACHE_DIR, `${id}.png`)
  if (existsSync(path)) return readFileSync(path)
  const res = await fetch(`${BLOB_BASE}/${id}.png`)
  if (!res.ok) throw new Error(`fetch ${id}: ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  mkdirSync(CACHE_DIR, { recursive: true })
  writeFileSync(path, buf)
  return buf
}

async function main(): Promise<void> {
  let failures = 0
  let runs = 0
  for (let rep = 0; rep < REPS; rep++) {
    for (const page of PAGES) {
      const buf = await loadPage(page.id)
      const t0 = Date.now()
      const letters = await detect(buf)
      if (letters === null) {
        console.error("No VLM provider available — set the provider's API key first.")
        process.exit(1)
      }
      runs++
      const got = new Set(letters)
      const truthSet = new Set(page.truth)
      const miss = page.truth.filter((l) => !got.has(l))
      const extra = letters.filter((l) => !truthSet.has(l))
      const ok = miss.length === 0 && extra.length === 0
      if (!ok) failures++
      console.log(
        `${ok ? "ok  " : "FAIL"} ${page.label.padEnd(34)}${Date.now() - t0}ms${ok ? "" : ` miss=[${miss.join(",")}] extra=[${extra.join(",")}] got=[${letters.join(",")}]`}`,
      )
      if (GAP_MS > 0) await new Promise((r) => setTimeout(r, GAP_MS))
    }
  }
  console.log(`\n${runs - failures}/${runs} perfect (mode=${MODE})`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
