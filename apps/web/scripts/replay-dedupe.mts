// Replay the dedupe stage on the stored pages of real note sets: which scans
// would a re-run pair as copies of one page, and which copy would the set
// use? Offline and read-only: one export, then no more database. Use it when
// a set shows the same page twice, or before changing which pages enter the
// stage, its thresholds or the order of its input.
//
//   npx tsx apps/web/scripts/replay-dedupe.mts sql                      # prints the export query
//   .claude/skills/diagnose/prod-sql.sh --csv "<query>" > <dir>/dedupe-pages.csv
//   cd apps/web && npx tsx scripts/replay-dedupe.mts <dir>/dedupe-pages.csv [noteSetId ...]
//
// Put <dir> in the scratchpad: the export holds the OCR text of every page.
// Run it from apps/web, so the `@/` imports resolve. It imports core and the
// parser from their `dist/`: build them first after a change there
// (`pnpm --filter "./packages/**" -r build`).
//
// It runs what `runDedupe` runs: the reset's kept links (`keptVersionIds`),
// the stage's input and order (`buildDedupeInputs`), the stage, and the pick
// for a page a person marked (`settleMarkedPages`), and the least clipped
// copy in use (`preferWholeStageCopies`; `--no-clip` leaves it out), then the
// copy with the least pencil (`preferCleanStageCopies`, from `files.pencil_marks`;
// `--no-pencil` leaves it out, and `--pencil <csv of id,pencil>` sets the
// measures, for pages measured locally with `measurePencil`). Not replayed:
// voice dedupe, which pairs more scans afterwards, inside the analysis.
//
// `--no-score` runs the stage without the score-page box match (the stage
// as it was before 2026-11-17), to diff what that match adds.
//
// Output, one line per pair, sorted, so two runs can be diffed:
//   <set> pair <older version> -> <copy in use>  d=<image distance> text=<similarity> [score=<box match>]
// with each page's sort order, upload day, the voice the parser reads on it
// now ("reads", or "score" for a page of the full score) and the voice stored
// on it ("has", with "by hand" when a person set it; a hidden version has
// none). Marks at the end of a line:
//   TWO PAGES TODAY     the stored links do not hold the two as one page, so
//                       a re-run would hide one of them. Look at both images
//                       (`files.preview_blob_url`) before trusting the pair.
//   READS DIFFER        the parser reads another voice on each.
//   HIDES A HAND-SET VOICE  the older version has a voice a person set and
//                       the copy in use has none.

import { readFileSync } from "node:fs"
import { executeDedupeStage } from "@notegruva/core/pipeline/stages/dedupe-stage"
import type { Clef } from "@notegruva/parser"
import { buildDedupeInputs, preferCleanStageCopies, preferWholeStageCopies } from "../src/lib/dedupe-inputs.js"
import { keptVersionIds, markedAtMs, settleMarkedPages, type PageCopy } from "../src/lib/later-scan.js"
import { placedByHand } from "../src/lib/voice-unassigned.js"

const EXPORT_SQL = `select jsonb_build_object('id', f.id, 'set', f.note_set_id, 'title', n.title, 'sort', f.sort_order, 'createdAt', f.created_at, 'dupOf', f.duplicate_of_id, 'ignoredAt', f.ignored_at, 'ignoredSource', f.ignored_source, 'isBlank', coalesce((f.clean_analysis->>'isBlank')::boolean, false), 'cut', f.scan_cut is not null, 'pencil', f.pencil_marks, 'approvedAt', f.page_approved_at, 'cat', f.page_category, 'catSource', f.page_category_source, 'voiceUnassignedAt', f.voice_unassigned_at, 'rescanAt', f.rescan_requested_at, 'inst', f.assigned_instrument, 'instSource', f.assigned_instrument_source, 'ocrText', sr.result->>'ocrText', 'imageHash', sr.result->>'imageHash', 'pageHeight', sr.result->'pageHeight', 'detectedClef', sr.result->'detectedClef', 'lines', (select jsonb_agg(jsonb_build_object('text', t.l->'text', 'height', t.l->'height', 'centerY', t.l->'centerY', 'centerX', t.l->'centerX') order by t.o) from jsonb_array_elements(sr.result->'lines') with ordinality as t(l, o)), 'rawLines', (select jsonb_agg(jsonb_build_object('text', t.l->'text', 'height', t.l->'height', 'centerY', t.l->'centerY', 'centerX', t.l->'centerX') order by t.o) from jsonb_array_elements(sr.result->'rawLines') with ordinality as t(l, o))) from files f join note_sets n on n.id = f.note_set_id join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract' and sr.status = 'done' where f.status = 'done' order by f.note_set_id, f.sort_order, f.created_at`

interface StoredVoice {
  name?: string
  key?: string
  voice?: number
  clef?: string
  pageIndex?: number
}

interface Page {
  id: string
  set: string
  title: string | null
  sort: number
  createdAt: string
  dupOf: string | null
  ignoredAt: string | null
  ignoredSource: "auto" | "manual" | null
  isBlank: boolean
  cut: boolean
  /** `files.pencil_marks`; absent in an export from before 2026-12-17. */
  pencil?: number | null
  approvedAt: string | null
  cat: "overview" | "instrument" | "cover" | "score" | null
  catSource: "auto" | "manual" | null
  voiceUnassignedAt: string | null
  rescanAt: string | null
  inst: StoredVoice | null
  instSource: "auto" | "manual" | null
  ocrText: string | null
  imageHash: string | null
  pageHeight?: number | null
  detectedClef?: Clef | null
  lines?: StoredLine[] | null
  /** Text only in an export made before 2026-11-17 (no positions). */
  rawLines: Array<StoredLine | string> | null
}

interface StoredLine {
  text: string
  height?: number
  centerY?: number
  centerX?: number
}

const asLine = (l: StoredLine | string): StoredLine => (typeof l === "string" ? { text: l } : l)

function loadPages(path: string): Page[] {
  // One jsonb column in psql's csv: a quoted field with doubled quotes.
  return readFileSync(path, "utf8")
    .split("\n")
    .slice(1)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l.startsWith('"') ? l.slice(1, -1).replace(/""/g, '"') : l) as Page)
}

const date = (s: string | null) => (s ? new Date(s) : null)
const short = (id: string) => id.slice(0, 8)

const voiceText = (v: StoredVoice) =>
  `${v.name}${v.key ? `[${v.key}]` : ""} v${v.voice ?? 1}${v.clef ? ` ${v.clef}` : ""}${v.pageIndex !== undefined ? ` p${v.pageIndex}` : ""}`

/** The voice stored on the page, or its category when it has none. */
function stored(p: Page): string {
  if (p.inst?.name) return `${voiceText(p.inst)}${p.instSource === "manual" ? " by hand" : ""}`
  if (p.dupOf) return "hidden"
  return p.cat === "instrument" || p.cat === null ? "no voice" : p.cat
}

async function replaySet(setId: string, pages: Page[]): Promise<{ lines: string[]; inStage: number; pairs: number }> {
  const byId = new Map(pages.map((p) => [p.id, p]))
  const marks = (p: Page) => ({
    pageCategory: p.cat,
    pageCategorySource: p.catSource,
    voiceUnassignedAt: date(p.voiceUnassignedAt),
    rescanRequestedAt: date(p.rescanAt),
    createdAt: new Date(p.createdAt),
  })

  // The reset before a re-run: every link is cleared but the kept ones.
  const kept = new Set(keptVersionIds(pages.map((p) => ({ id: p.id, duplicateOfId: p.dupOf, ...marks(p) }))))
  // Blank pages the pipeline ignores sit the stage out; a member's own
  // decision stands either way (lib/detect-ignored.ts).
  const ignoredByHand = (p: Page) => p.ignoredAt !== null && p.ignoredSource === "manual"
  const autoIgnored = (p: Page) => p.ignoredSource !== "manual" && p.isBlank

  const pageRows = pages
    .filter((p) => !autoIgnored(p))
    .map((p) => ({
        id: p.id,
        duplicateOfId: kept.has(p.id) ? p.dupOf : null,
        ignoredByHand: ignoredByHand(p),
        approvedAtMs: date(p.approvedAt)?.getTime() ?? null,
        cut: p.cut,
        pencil: pencilOverride.get(p.id) ?? p.pencil ?? null,
        placedByHand: placedByHand({ ...marks(p), assignedInstrumentSource: p.instSource }),
        sortOrder: p.sort,
        ...(p.catSource === "manual" ? { categoryByHand: p.cat } : {}),
      }))
  const extractOf = (id: string) => {
    const p = byId.get(id)
    if (!p) return undefined
    return {
      ocrText: p.ocrText ?? undefined,
      imageHash: p.imageHash ?? undefined,
      rawLines: p.rawLines?.map(asLine),
      lines: p.lines ?? undefined,
      pageHeight: p.pageHeight ?? undefined,
      detectedClef: p.detectedClef ?? undefined,
    }
  }
  const inputs = buildDedupeInputs(pageRows, extractOf)

  const stage = await executeDedupeStage({
    files: noScore ? inputs.map(({ scoreBoxes: _, ...rest }) => rest) : inputs,
  })
  const copies = new Map<string, PageCopy>(
    pages.map((p) => [
      p.id,
      {
        fileId: p.id,
        createdAtMs: new Date(p.createdAt).getTime(),
        markedAtMs: markedAtMs(marks(p)),
        ignoredByHand: ignoredByHand(p),
      },
    ]),
  )
  const settled = settleMarkedPages(stage.duplicates, (id) => copies.get(id))
  const { decided } = settled
  // The least clipped copy of a page in use, as run-dedupe.ts does.
  const { duplicates: whole, replaced } = noClip
    ? { ...settled, replaced: new Map<string, string>() }
    : preferWholeStageCopies(settled.duplicates, pageRows, inputs, extractOf, (id) => decided.has(id))
  // Then the copy with the least pencil, as run-dedupe.ts does.
  const { duplicates, replaced: cleaner } = noPencil
    ? { duplicates: whole, replaced: new Map<string, string>() }
    : preferCleanStageCopies(whole, pageRows, inputs, extractOf, (id) => decided.has(id))

  const reads = new Map(
    inputs.map((i) => [i.fileId, i.scoreBoxes ? "score" : i.instruments?.[0] ? voiceText(i.instruments[0]) : "nothing"]),
  )
  // A pair the stage made by the score-page box match shows that match.
  const scoreMatchOf = (fileId: string, duplicateOfId: string) => {
    const c = stage.comparisons.find((x) => x.fileA === duplicateOfId && x.fileB === fileId)
    return c?.scoreMatch != null && c.result === "duplicate" ? ` score=${c.scoreMatch.toFixed(2)}` : ""
  }
  const describe = (id: string) => {
    const p = byId.get(id)
    if (!p) return short(id)
    return `${short(id)} (${p.sort} ${p.createdAt.slice(0, 10)} reads ${reads.get(id) ?? "-"}, has ${stored(p)})`
  }
  // The page a copy belongs to today, by the stored links. Old rows can
  // still hold a chain (a version of a version), so follow it to its end.
  const root = (id: string): string => {
    const seen = new Set<string>()
    let at = id
    for (let next = byId.get(at)?.dupOf; next && !seen.has(next); next = byId.get(at)?.dupOf) {
      seen.add(at)
      at = next
    }
    return at
  }
  const lines: string[] = []
  for (const d of duplicates) {
    const older = byId.get(d.fileId)
    const inUse = byId.get(d.duplicateOfId)
    const marks = [
      root(d.fileId) !== root(d.duplicateOfId) ? "TWO PAGES TODAY" : "",
      reads.get(d.fileId) !== reads.get(d.duplicateOfId) ? "READS DIFFER" : "",
      older?.inst?.name && older.instSource === "manual" && !inUse?.inst?.name ? "HIDES A HAND-SET VOICE" : "",
    ].filter(Boolean)
    lines.push(
      `${short(setId)} pair ${describe(d.fileId)} -> ${describe(d.duplicateOfId)}  d=${d.imageDistance} text=${d.textSimilarity.toFixed(2)}${scoreMatchOf(d.fileId, d.duplicateOfId)}${marks.length > 0 ? `  ${marks.join(", ")}` : ""}`,
    )
  }
  for (const [inUse, replaces] of decided) {
    lines.push(
      replaces
        ? `${short(setId)} mark ${describe(inUse)} replaces ${describe(replaces)}, which a person marked`
        : `${short(setId)} mark ${describe(inUse)} has a person's mark and stays in use: no newer scan`,
    )
  }
  // Each copy the clipped-text rule put in use, with the line pairs it read.
  for (const [inUse, clipped] of replaced) {
    lines.push(`${short(setId)} unclipped ${describe(clipped)} -> ${describe(inUse)}`)
  }
  // Each copy the pencil rule put in use, with both measures.
  const pencilOf = (id: string) => pageRows.find((r) => r.id === id)?.pencil
  for (const [inUse, marked] of cleaner) {
    lines.push(`${short(setId)} clean ${describe(marked)} pencil=${pencilOf(marked)} -> ${describe(inUse)} pencil=${pencilOf(inUse)}`)
  }
  for (const id of kept) lines.push(`${short(setId)} kept ${describe(id)} stays a version of ${describe(byId.get(id)?.dupOf ?? "")}`)
  return { lines: lines.sort(), inStage: inputs.length, pairs: duplicates.length }
}

const args = process.argv.slice(2)
const noScore = args.includes("--no-score")
const noClip = args.includes("--no-clip")
const noPencil = args.includes("--no-pencil")
const pencilAt = args.indexOf("--pencil")
const pencilFile = pencilAt >= 0 ? args[pencilAt + 1] : undefined
const pencilOverride = new Map<string, number>(
  pencilFile
    ? readFileSync(pencilFile, "utf8")
        .trim()
        .split("\n")
        .map((l) => l.split(","))
        .filter(([, v]) => v !== undefined && /^\d+$/.test(v))
        .map(([id, v]) => [id, Number(v)])
    : [],
)
const [first, ...rest] = args.filter(
  (a, i) => !["--no-score", "--no-clip", "--no-pencil", "--pencil"].includes(a) && (pencilAt < 0 || i !== pencilAt + 1),
)
if (first === "sql") {
  console.log(EXPORT_SQL)
} else if (first) {
  const all = loadPages(first)
  const sets = new Map<string, Page[]>()
  for (const p of all) sets.set(p.set, [...(sets.get(p.set) ?? []), p])
  for (const [setId, pages] of sets) {
    if (rest.length > 0 && !rest.includes(setId)) continue
    const { lines, inStage, pairs } = await replaySet(setId, pages)
    console.log(`\n== ${setId} ${pages[0].title ?? "(no title)"}: ${pages.length} pages, ${inStage} in the stage, ${pairs} paired`)
    for (const line of lines) console.log(line)
  }
} else {
  console.error("usage: replay-dedupe.mts sql | <dedupe-pages.csv> [--no-score] [noteSetId ...]")
  process.exit(1)
}
