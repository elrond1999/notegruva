/**
 * Replay voice dedupe (the second step that hides a page as a duplicate) on
 * the stored pages of real note sets, and judge every duplicate link by what
 * the two pages print. Offline and read-only: two exports, then no database.
 *
 * Use it when a voice lost a page or a whole part ("the song is not there"),
 * to count wrong duplicate links in production, and before and after a change
 * to voice dedupe, the voice slot or the parser (diff the two outputs).
 *
 *   npx tsx .claude/skills/diagnose/replay-voice-dedupe.mts sql   # prints the query for the dedupe stage's pairs
 *   .claude/skills/diagnose/prod-sql.sh --csv "<query>" > <dir>/stage-pairs.csv
 *   npx tsx .claude/skills/diagnose/replay-voice-dedupe.mts <dir>/dedupe-pages.csv [--stage <dir>/stage-pairs.csv] [--stored] [--pencil <id,pencil csv> | --no-pencil] [noteSetId ...]
 *
 * `dedupe-pages.csv` is the export of `apps/web/scripts/replay-dedupe.mts sql`
 * (one export serves both replays). Put <dir> in the scratchpad: it holds the
 * OCR text of every page. Run from the repo root. Core is read from source,
 * so a change there counts at once. The parser is not: core imports
 * `@notegruva/parser`, which is its `dist/`. After a parser change run
 * `pnpm --filter @notegruva/parser build` first, or the replay shows no change.
 *
 * What it runs, per set: the analyze heuristic on every page (no model call),
 * then `executeVoiceDedupeStage` on the pages that reach it in production
 * (not ignored, not hidden by the dedupe stage, with a voice), in the slot
 * `voiceSlot` gives, with `{ maxPagesPerSlot: 2 }` as `runVoiceDedupe` does.
 * A voice a person set by hand is used as stored.
 *
 * The pencil measure (`files.pencil_marks`) is taken from the export;
 * `--pencil <csv>` sets it per page id (pages measured locally with
 * `measurePencil`, before the column held them), `--no-pencil` leaves the
 * pencil rank out, so a diff of the two runs shows what it changes.
 *
 * Not replayed: key consensus (a page whose key was filled from a sibling sits
 * in another slot here), the pieces of a split suggestion, and the pick for a
 * page marked for a new scan. Without `--stage` no page is held back, so the
 * dedupe stage's twins are paired here too.
 *
 * Output, one line per pair, sorted, so two runs can be diffed:
 *   <set> pair <hidden> -> <shown>  slot=<slot> d=<image distance> full=<full text likeness> by=<image|text|other>
 * Marks at the end of a line:
 *   NOT STORED          production shows this page today; a new run would hide it.
 *   STORED BEHIND <id>  production hides it behind another page.
 *   TITLES DIFFER       both pages read numbered song or movement titles
 *                       ("11. O Holy Night") and share none: different pages.
 *   PART LINES DIFFER   the pages' part lines differ ("Part 3 in C" and
 *                       "Super Part in C", "PART 3" and "PART 4", "T.C." and
 *                       "B.C."): different parts.
 * The two marks are the rules of `packages/core/src/pipeline/page-identity.ts`.
 * Both dedupe steps ask them since 2026-12-10, so a replayed pair carries
 * neither: they show on links stored before that, or made by hand.
 * `stored only` lines are links production holds that the replay does not
 * make. `--stored` adds a list of every stored link (either step) with a
 * TITLES DIFFER or PART LINES DIFFER mark: the links that are wrong by text.
 * That count is a lower bound. Two parts that print the same words and differ
 * only in the notes carry no mark. Read by hand on 2026-12-10: 108 of 2,984.
 */
import { readFileSync } from "node:fs"
import { hammingDistance } from "../../../packages/image/src/dhash.js"
import { executeAnalyzeStage } from "../../../packages/core/src/pipeline/stages/analyze-stage.js"
import { executeVoiceDedupeStage } from "../../../packages/core/src/pipeline/stages/voice-dedupe-stage.js"
import type { VoiceDedupeFileInput } from "../../../packages/core/src/pipeline/stages/voice-dedupe-stage.js"
import { pageDifference, readPageIdentity } from "../../../packages/core/src/pipeline/page-identity.js"
import type { PageIdentity } from "../../../packages/core/src/pipeline/page-identity.js"
import { hasVariableClef } from "../../../packages/parser/src/index.js"
import { edgeLines } from "../../../packages/core/src/pipeline/clipped-copy.js"

const STAGE_SQL = `select sr.note_set_id, d->>'fileId' as file_id, d->>'duplicateOfId' as prim from stage_runs sr cross join lateral jsonb_array_elements(sr.result->'duplicates') d where sr.stage = 'dedupe' and sr.file_id is null and sr.status = 'done' and sr.created_at = (select max(s2.created_at) from stage_runs s2 where s2.note_set_id = sr.note_set_id and s2.stage = 'dedupe' and s2.file_id is null and s2.status = 'done')`

interface Line { text?: string; height?: number; centerY?: number; centerX?: number }
interface StoredVoice { name?: string; key?: string; voice?: number; clef?: string; pageIndex?: number }
interface Page {
  id: string
  set: string
  title: string | null
  sort: number
  createdAt: string
  dupOf: string | null
  ignoredAt: string | null
  isBlank: boolean
  cut: boolean
  pencil?: number | null
  approvedAt: string | null
  inst: StoredVoice | null
  instSource: "auto" | "manual" | null
  ocrText: string | null
  imageHash: string | null
  pageHeight?: number | null
  detectedClef?: string | null
  lines?: Line[] | null
  rawLines: Line[] | null
}

const args = process.argv.slice(2)
if (args[0] === "sql") {
  console.log(STAGE_SQL)
  process.exit(0)
}
const take = (flag: string): string | undefined => {
  const at = args.indexOf(flag)
  if (at === -1) return undefined
  const [, value] = args.splice(at, 2)
  return value
}
const stagePath = take("--stage")
const pencilPath = take("--pencil")
const noPencil = args.includes("--no-pencil")
if (noPencil) args.splice(args.indexOf("--no-pencil"), 1)
const pencilOverride = new Map<string, number>(
  pencilPath
    ? readFileSync(pencilPath, "utf8")
        .trim()
        .split("\n")
        .map((l) => l.split(","))
        .filter(([, v]) => v !== undefined && /^\d+$/.test(v))
        .map(([id, v]) => [id, Number(v)])
    : [],
)
const listStored = args.includes("--stored")
if (listStored) args.splice(args.indexOf("--stored"), 1)
const [exportPath, ...onlySets] = args
if (!exportPath) {
  console.error("usage: replay-voice-dedupe.mts <dedupe-pages.csv> [--stage <stage-pairs.csv>] [--stored] [noteSetId ...]")
  process.exit(1)
}

// The export is one JSON object per row, quoted the csv way.
const pages = readFileSync(exportPath, "utf8")
  .split("\n")
  .slice(1)
  .filter((l) => l.trim().length > 0)
  .map((l) => JSON.parse(l.startsWith('"') ? l.slice(1, -1).replace(/""/g, '"') : l) as Page)
const byId = new Map(pages.map((p) => [p.id, p]))
const sets = new Map<string, Page[]>()
for (const p of pages) {
  if (onlySets.length > 0 && !onlySets.includes(p.set)) continue
  sets.set(p.set, [...(sets.get(p.set) ?? []), p])
}

// Pages the dedupe stage hid: in its recorded list and still hidden today.
const stageHidden = new Set<string>()
if (stagePath) {
  for (const row of readFileSync(stagePath, "utf8").split("\n").slice(1)) {
    const fileId = row.split(",")[1]?.trim()
    if (fileId && byId.get(fileId)?.dupOf) stageHidden.add(fileId)
  }
}

// --- what the two pages print ---------------------------------------------

// The two rules of `page-identity.ts`, as the pipeline reads them. Since
// 2026-12-10 both dedupe steps ask them, so a replayed pair never carries a
// mark. A stored link can: it was made before the rules, or by hand.
const identities = new Map<string, PageIdentity>()
function identityOf(p: Page): PageIdentity {
  let identity = identities.get(p.id)
  if (!identity) {
    identity = readPageIdentity({ rawLines: (p.rawLines ?? []).map((l) => l.text ?? ""), ocrText: p.ocrText ?? "" })
    identities.set(p.id, identity)
  }
  return identity
}

function textMarks(a: Page, b: Page): string[] {
  const difference = pageDifference(identityOf(a), identityOf(b))
  if (difference === "numbered-titles") return ["TITLES DIFFER"]
  return difference === "part-lines" ? ["PART LINES DIFFER"] : []
}

// --- the replay -----------------------------------------------------------

const fixLines = (ls: Line[] | null | undefined) =>
  (ls ?? []).map((l) => ({
    text: l.text ?? "",
    height: l.height ?? 0,
    centerY: l.centerY ?? 0,
    ...(l.centerX !== undefined ? { centerX: l.centerX } : {}),
  }))

function slotOf(v: StoredVoice): string {
  const base = `${v.name}|${v.key ?? ""}|${v.voice ?? 1}`
  return v.name && !hasVariableClef(v.name) ? `${base}|${v.clef ?? ""}` : base
}

// The analyze stage calls a model when a key is set. This replay never does.
delete process.env.ANTHROPIC_API_KEY
delete process.env.GEMINI_API_KEY

const out: string[] = []
const total = { pairs: 0, notStored: 0, storedOnly: 0, marked: 0 }
const log = console.log
for (const [setId, ps] of sets) {
  console.log = () => {}
  let read: Awaited<ReturnType<typeof executeAnalyzeStage>>
  try {
    read = await executeAnalyzeStage({
      files: ps.map((p) => ({
        fileId: p.id,
        ocrText: p.ocrText ?? "",
        lines: fixLines(p.lines),
        rawLines: p.rawLines ? fixLines(p.rawLines) : undefined,
        pageHeight: p.pageHeight ?? 0,
        isDuplicate: stageHidden.has(p.id),
        imageHash: p.imageHash ?? undefined,
        detectedClef: (p.detectedClef ?? undefined) as never,
      })),
    })
  } catch (e) {
    console.log = log
    out.push(`${setId} FAILED ${e instanceof Error ? e.message : String(e)}`)
    continue
  }
  console.log = log
  const readById = new Map(read.pages.map((pg) => [pg.fileId, pg]))

  const files: VoiceDedupeFileInput[] = []
  for (const p of ps) {
    if (p.ignoredAt || stageHidden.has(p.id)) continue
    const pg = readById.get(p.id)
    const byHand = p.instSource === "manual" && p.inst?.name ? p.inst : null
    // Only a page read as an instrument page gets a voice (`persistAnalyzeResults`).
    const voice: StoredVoice | null = byHand ?? (pg?.instrument && pg.pageType === "instrument"
      ? { name: pg.instrument, key: pg.key ?? undefined, voice: pg.voice ?? undefined, clef: pg.clef ?? undefined, pageIndex: pg.pageIndex ?? undefined }
      : null)
    if (!voice?.name) continue
    const fullText = (p.rawLines ?? []).map((l) => l.text ?? "").join("\n")
    files.push({
      fileId: p.id,
      slot: slotOf(voice),
      ocrText: p.ocrText ?? "",
      scanCut: p.cut,
      ...(() => {
        const pencil = pencilOverride.get(p.id) ?? p.pencil ?? undefined
        return !noPencil && pencil != null ? { pencil } : {}
      })(),
      ...(p.approvedAt ? { approvedAtMs: new Date(p.approvedAt).getTime() } : {}),
      sortOrder: p.sort,
      createdAtMs: new Date(p.createdAt).getTime(),
      ...(p.imageHash ? { imageHash: p.imageHash } : {}),
      ...(fullText ? { fullText } : {}),
      ...(p.rawLines ? { rawLines: p.rawLines.map((l) => l.text ?? "") } : {}),
      ...(p.rawLines ? { edgeLines: edgeLines(p.rawLines.map((l) => ({ text: l.text ?? "", centerY: l.centerY })), p.pageHeight ?? undefined) } : {}),
      ...(voice.pageIndex !== undefined ? { pageIndex: voice.pageIndex } : {}),
      ...(pg?.pageOrder?.first ? { firstPage: true } : {}),
      ...(voice.clef ? { clef: voice.clef as never } : {}),
    })
  }

  const { duplicates } = executeVoiceDedupeStage({ files }, { maxPagesPerSlot: 2 })
  const made = new Set(duplicates.map((d) => d.fileId))
  for (const d of duplicates) {
    const a = byId.get(d.fileId)!
    const b = byId.get(d.duplicateOfId)!
    const by = d.imageDistance <= 15 ? "image" : d.fullTextSimilarity >= 0.9 ? "text" : "other"
    const marks = textMarks(a, b)
    if (!a.dupOf) marks.unshift("NOT STORED")
    else if (a.dupOf !== b.id) marks.unshift(`STORED BEHIND ${a.dupOf}`)
    total.pairs++
    if (!a.dupOf) total.notStored++
    out.push(
      `${setId} pair ${a.id} -> ${b.id}  slot=${d.slot} d=${Number.isFinite(d.imageDistance) ? d.imageDistance : "-"} full=${d.fullTextSimilarity.toFixed(2)} by=${by}${marks.length ? `  ${marks.join("  ")}` : ""}`,
    )
  }
  for (const p of ps) {
    if (!p.dupOf || stageHidden.has(p.id) || made.has(p.id) || p.ignoredAt) continue
    // Without --stage a stored link the replay does not make may be the dedupe stage's.
    total.storedOnly++
    const prim = byId.get(p.dupOf)
    const marks = prim ? textMarks(p, prim) : []
    out.push(`${setId} stored only ${p.id} -> ${p.dupOf}${marks.length ? `  ${marks.join("  ")}` : ""}`)
  }
}

for (const l of out.sort()) console.log(l)

if (listStored) {
  console.log("\nstored links that are wrong by text (lower bound):")
  for (const ps of sets.values()) {
    for (const p of ps) {
      const prim = p.dupOf ? byId.get(p.dupOf) : undefined
      if (!prim) continue
      const marks = textMarks(p, prim)
      if (marks.length === 0) continue
      total.marked++
      const d = p.imageHash && prim.imageHash ? hammingDistance(BigInt(`0x${p.imageHash}`), BigInt(`0x${prim.imageHash}`)) : "-"
      console.log(`${p.set} ${p.id} behind ${prim.id}  d=${d} ${stagePath ? (stageHidden.has(p.id) ? "dedupe stage" : "voice dedupe") : "step unknown"}  ${marks.join("  ")}  "${p.title ?? ""}"`)
    }
  }
}

console.error(
  `\n${sets.size} sets, ${total.pairs} pairs replayed (${total.notStored} not stored today), ${total.storedOnly} stored links not replayed` +
    (listStored ? `, ${total.marked} stored links wrong by text` : "") +
    (stagePath ? "" : "\nno --stage file: the dedupe stage's twins are paired here too"),
)
