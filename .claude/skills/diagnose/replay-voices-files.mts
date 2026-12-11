/**
 * Re-analyze every stored set offline and print, per set, its voice rows, what
 * is missing, and the files a sync to Styreportalen would plan. Shows what a
 * change to the parser, the analyze stage, voice identity or the archive names
 * does to real sets, before any of them is analyzed again.
 *
 *   # <dir>/pages.csv is the census export of every page (SKILL.md, *Census of every page*)
 *   cd apps/web && npx tsx ../../.claude/skills/diagnose/replay-voices-files.mts <dir>/pages.csv [--flex] > <dir>/new.txt
 *
 * `--flex` prints only the flex sets. Run it before and after a change and
 * `diff` the two outputs. Build the parser and core first: both come from their
 * `dist/`. Run from `apps/web`, for the `@/` alias. Reads no database and calls
 * no model.
 *
 * Watch for "!! n voices, m files": two voices went into one file. That is how
 * "Part 2 in Eb" and "Part 2 in C" sharing a file was found (2026-12-11).
 * One voice with a clef and one with none is no bug: they share a file on purpose
 * (`voiceLabeler`; *Home for Christmas* and *STATUE OF LIBERTY* that day).
 *
 * Not the whole analysis: renames, merges, the piece split and voice dedupe are
 * left out, and the `files` line knows nothing of what a set already uploaded.
 * A page a person placed keeps its stored voice.
 */
import { readFileSync } from "node:fs"
import type { AssignedInstrument, PageEntry } from "../../../apps/web/src/app/_components/types.ts"
import {
  computeVoiceValidationSummary,
  type ExpectedInstrument,
} from "../../../apps/web/src/app/notesett/[id]/_components/voice-validation-summary.ts"
import { computeExpectedWithVariants } from "../../../apps/web/src/lib/expected-variants.ts"
import { planNotefils } from "../../../apps/web/src/lib/external/styreportalen/notefil-plan.ts"
import { missingPageParts } from "../../../apps/web/src/lib/flex-parts.ts"
import { reconcileKeysWithinVoice } from "../../../apps/web/src/lib/key-consensus.ts"
import { executeAnalyzeStage, type AnalyzeFileInput } from "../../../packages/core/dist/pipeline/stages/analyze-stage.js"

interface Page {
  id: string
  set: string
  title: string | null
  inst: AssignedInstrument | null
  src: string | null
  dupOf: string | null
  ign: boolean
  imageType?: string | null
  pageHeight: number | null
  detectedClef: string | null
  ocrText: string | null
  lines: AnalyzeFileInput["lines"] | null
  rawLines: AnalyzeFileInput["lines"] | null
}

const args = process.argv.slice(2)
const flexOnly = args.includes("--flex")
const csv = args.find((a) => !a.startsWith("--"))
if (!csv) {
  console.error("usage: replay-voices-files.mts <pages.csv> [--flex]")
  process.exit(2)
}
delete process.env.ANTHROPIC_API_KEY
console.error = () => undefined // the pipeline's own progress lines

const pages = readFileSync(csv, "utf8")
  .split("\n")
  .slice(1)
  .filter((l) => l.trim().length > 0)
  .map((l) => JSON.parse(l.startsWith('"') ? l.slice(1, -1).replace(/""/g, '"') : l) as Page)
const sets = new Map<string, Page[]>()
for (const p of pages) {
  if (p.ign || p.ocrText === null || /^Skanning fra/.test(p.title ?? "")) continue
  sets.set(p.set, [...(sets.get(p.set) ?? []), p])
}

let shown = 0
for (const [, ps] of [...sets].sort((a, b) => (a[1][0].title ?? "").localeCompare(b[1][0].title ?? ""))) {
  const out = await executeAnalyzeStage({
    files: ps.map((p): AnalyzeFileInput => ({
      fileId: p.id,
      ocrText: p.ocrText ?? "",
      lines: p.lines ?? [],
      rawLines: p.rawLines ?? undefined,
      pageHeight: p.pageHeight ?? 0,
      isDuplicate: p.dupOf !== null,
      ...(p.imageType ? { imageType: p.imageType as AnalyzeFileInput["imageType"] } : {}),
      ...(p.detectedClef ? { detectedClef: p.detectedClef as AnalyzeFileInput["detectedClef"] } : {}),
    })),
  })
  if (flexOnly && !out.isFlex) continue
  shown++

  const placed = new Map(ps.flatMap((p) => (p.src === "manual" && p.inst ? [[p.id, p.inst] as const] : [])))
  const copies = new Set(ps.filter((p) => p.dupOf !== null).map((p) => p.id))
  let voices = out.pages.flatMap((p) => {
    if (copies.has(p.fileId)) return []
    const byHand = placed.get(p.fileId)
    if (byHand) return [{ fileId: p.fileId, voice: byHand, read: { name: p.instrument ?? "", part: p.part }, manual: true }]
    if (p.pageType !== "instrument" || !p.instrument) return []
    const voice = { name: p.instrument, key: p.key ?? "", voice: p.voice ?? 1, clef: p.clef, part: p.part, label: p.label, group: p.group } as AssignedInstrument
    return [{ fileId: p.fileId, voice, read: undefined, manual: false }]
  })
  const keys = new Map(
    reconcileKeysWithinVoice(voices.map((v) => ({ ...v.voice, fileId: v.fileId, isManual: v.manual }))).map((u) => [u.fileId, u.newKey]),
  )
  voices = voices.map((v) => ({ ...v, voice: { ...v.voice, key: keys.get(v.fileId) ?? v.voice.key } }))
  if (out.isFlex) {
    const found = missingPageParts(voices)
    voices = voices.map((v) => ({ ...v, voice: { ...v.voice, ...(found.has(v.fileId) ? { part: found.get(v.fileId) } : {}) } }))
  }

  const list = out.overviewInstruments.map((o) => ({ ...o, source: "overview" as const })) as ExpectedInstrument[]
  const entry = (id: string, i: number): PageEntry => ({ id, name: "", jobId: "", cleanStatus: "done", activeStage: null, sortOrder: i })
  const entries: PageEntry[] = [
    ...voices.map((v, i): PageEntry => ({ ...entry(v.fileId, i), pageCategory: "instrument", assignedInstrument: v.voice })),
    ...out.pages
      .filter((p) => p.pageType === "score" || p.partCount)
      .map((p, i): PageEntry => ({
        ...entry(p.fileId, i),
        pageCategory: p.pageType as PageEntry["pageCategory"],
        assignedInstrument: null,
        analysis: { flexPartCount: p.partCount } as PageEntry["analysis"],
      })),
  ]
  const summary = computeVoiceValidationSummary(
    computeExpectedWithVariants(list, voices.map((v) => v.voice)) as ExpectedInstrument[],
    entries,
  )
  const files = planNotefils(
    entries.map((e, i) => ({ fileId: e.id, contentHash: e.id, sortOrder: i, pageCategory: e.pageCategory ?? null, assignedInstrument: e.assignedInstrument ?? null })),
  ).filter((p) => p.key !== "score")
  const rows = summary.orderedRows.filter((r) => r.pages.length > 0).length

  console.log(`\n${ps[0].title ?? "(no title)"}${out.isFlex ? " [flex]" : ""}: ${voices.length} pages, missing: ${summary.missingNames.join(", ") || "none"}`)
  for (const s of summary.sections) {
    console.log(`   ${s.displayName}: ${s.rows.map((r) => `${r.label} x${r.pages.length}`).join("; ")}`)
  }
  console.log(`   files: ${files.map((p) => p.filename).join(" | ")}`)
  if (files.length !== rows) console.log(`   !! ${rows} voices, ${files.length} files`)
}
console.log(`\n${sets.size} sets, ${shown} shown`)
