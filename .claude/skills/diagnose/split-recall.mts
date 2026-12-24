/**
 * How well does the split suggestion find two songs in one set, and how often
 * does it cut a set that is one song? Runs the piece-cluster stage of HEAD and
 * of your working tree over an export of every page, offline.
 *
 *   # export once: SKILL.md, *Census of every page* (<dir>/pages.csv)
 *   npx tsx .claude/skills/diagnose/split-recall.mts <dir>/pages.csv [--step N]
 *
 * Single sets: which stored sets are offered a split (nearly all are false).
 * Joined pairs: two real sets back to back, where the right cut is known.
 * `--step` pairs each set with another partner, for a second sample.
 */
import { readFileSync } from "node:fs"
import { importHeadAndNow } from "./head-copy.mjs"
import type { PieceClusterPageInput } from "../../../packages/core/src/pipeline/stages/piece-cluster-stage.js"

delete process.env.ANTHROPIC_API_KEY // the heuristic path: no page text leaves this machine
const { executeAnalyzeStage } = await import("../../../packages/core/src/pipeline/stages/analyze-stage.js")
type Stage = typeof import("../../../packages/core/src/pipeline/stages/piece-cluster-stage.js")

interface OcrLine { text: string; height: number; centerY: number }
interface Page {
  id: string; set: string; org: string | null; title: string | null; ign?: boolean; dupOf?: string | null
  cat: PieceClusterPageInput["pageType"]; imageHash?: string | null; pageHeight: number | null
  inst: { name?: string; key?: string; voice?: number; clef?: string; part?: string; pageIndex?: number; group?: PieceClusterPageInput["group"] } | null
  ocrText: string | null; lines: OcrLine[] | null; rawLines: OcrLine[] | null
}

const [csv, ...args] = process.argv.slice(2)
if (!csv) {
  console.error("usage: split-recall.mts <pages.csv> [--step N]")
  process.exit(2)
}
const step = args.includes("--step") ? Number(args[args.indexOf("--step") + 1]) : 7

const stored = new Map<string, Page[]>()
for (const line of readFileSync(csv, "utf8").split("\n").slice(1)) {
  if (!line.trim()) continue
  const page = JSON.parse(line.startsWith('"') ? line.slice(1, -1).replace(/""/g, '"') : line) as Page
  if (!page.ign && page.title) stored.set(page.set, [...(stored.get(page.set) ?? []), page])
}

const sets: Array<{ title: string; org: string; pages: PieceClusterPageInput[] }> = []
for (const pages of stored.values()) {
  const { pages: read } = await executeAnalyzeStage({
    files: pages.map((p) => ({
      fileId: p.id, ocrText: p.ocrText ?? "", lines: p.lines ?? [], rawLines: p.rawLines ?? undefined,
      pageHeight: p.pageHeight ?? 0, isDuplicate: Boolean(p.dupOf), imageHash: p.imageHash ?? undefined,
    })),
  })
  const byId = new Map(read.map((r) => [r.fileId, r]))
  sets.push({
    title: pages[0].title ?? "", org: pages[0].org ?? "",
    pages: pages.filter((p) => !p.dupOf).map((p, i) => ({
      fileId: p.id, sortOrder: i, title: byId.get(p.id)?.title ?? "", pageType: p.cat,
      arrangers: byId.get(p.id)?.arrangers ?? [],
      slot: p.inst?.name ? [p.inst.name, p.inst.key ?? "", p.inst.voice ?? 1, p.inst.clef ?? "", p.inst.part ?? ""].join("|") : null,
      group: p.inst?.group, pageIndex: p.inst?.pageIndex, ocrText: p.ocrText ?? "", imageHash: p.imageHash ?? undefined,
    })),
  })
}

const { head, now, cleanup } = await importHeadAndNow<Stage>("packages/core/src/pipeline/stages/piece-cluster-stage.ts")
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, "")
const fit = sets.filter((s) => s.pages.length >= 6 && s.pages.length <= 90)
for (const [name, stage] of [["HEAD", head], ["working tree", now]] as const) {
  const cut = sets.filter((s) => stage.executePieceClusterStage({ pages: s.pages }).pieces.length > 0)
  console.log(`${name}: ${cut.length} of ${sets.length} single sets offered a split: ${cut.map((s) => s.title).join("; ")}`)
  const count = { pairs: 0, right: 0, elsewhere: 0, none: 0 }
  fit.forEach((a, i) => {
    const b = fit[(i + step) % fit.length]
    if (a === b || a.org !== b.org || plain(a.title) === plain(b.title)) return
    count.pairs++
    const out = stage.executePieceClusterStage({ pages: [...a.pages, ...b.pages].map((p, k) => ({ ...p, sortOrder: k })) })
    if (out.boundaries.some((x) => x.afterFileId === a.pages.at(-1)?.fileId)) count.right++
    else if (out.pieces.length > 0) count.elsewhere++
    else count.none++
  })
  console.log(`${name}: joined pairs ${JSON.stringify(count)}`)
}
cleanup()
