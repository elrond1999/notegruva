/**
 * What the parser reads on pages no analysis has seen yet: the title, page
 * type, credits, fingerprints (footer, and a store's order number in the
 * margin) and running titles (the song's name in the small line beside the
 * page number), from each page's stored OCR (the extract stage's result). Batch grouping sorts a batch by it
 * (lib/ingest-grouping.ts), and the staging area suggests places for its
 * pages by it (lib/staging-suggestions.ts). Parsing is cheap per page
 * (under 1 ms, measured over 2,329 pages on 2026-11-17), but every set page
 * reads the whole staging area, about 2,000 pages: some seconds of blocked
 * CPU on the web machine per render (2026-12-16). So each page's parse is
 * kept in memory, keyed by its extract run and when that run last stored a
 * result; a re-read stores a new result and so a new key. A deploy starts
 * the memory empty, which also picks up a changed parser.
 */
import { db } from "@/db/index"
import { voiceNameId } from "@/lib/voice-names"
import { stageRuns } from "@/db/schema"
import type { OcrLine, PageEvidence } from "@notegruva/core/pipeline"
import { hasAnyCredit, runningTitles } from "@notegruva/core/pipeline"
import { executeParseStage } from "@notegruva/core/pipeline/stages/parse-stage"
import {
  footerFingerprints,
  footerPageNumber,
  marginFingerprints,
  marginPageNumber,
  type Clef,
  type MarginLine,
  type ParseResult,
  type TurnedLine,
} from "@notegruva/parser"
import { and, eq, inArray, sql } from "drizzle-orm"

export interface ParsedPage {
  title: string
  pageType: PageEvidence["pageType"]
  arrangers: string[]
  composers: string[]
  voiceIds: string[]
  credited: boolean
  fingerprints: string[]
  runningTitles: string[]
  headerLines: string[]
  /** Whether the part on the page is a numbered one ("Part 1 in Bb"), or null
   *  when the page does not say: page 2 of a part, a cover, a score. */
  numberedPart: boolean | null
  /** Median staff length as a share of the page width (extract), or null:
   *  no staves, or a page processed before staff widths were stored. */
  staffWidth: number | null
  /** The page number printed on the page, when one is read: the part
   *  label's own ("Baritone - 2"), else the footer's, else a lone number in
   *  the margin. */
  printedPage: number | null
}

interface StoredExtract {
  ocrText?: string
  lines?: OcrLine[]
  rawLines?: OcrLine[]
  pageHeight?: number
  detectedClef?: Clef
  marginLines?: MarginLine[]
  turnedLines?: TurnedLine[]
  staffWidth?: number | null
}

function readHeaderLines(extract: StoredExtract | undefined): string[] {
  const height = extract?.pageHeight ?? 0
  // Extract can trim a title that overlaps the first staff. Include raw
  // lines from the same band when they were stored.
  const lines = [...(extract?.lines ?? []), ...(extract?.rawLines ?? [])]
  const text = height > 0 && lines.some((line) => Number.isFinite(line.centerY))
    ? lines.filter((line) => line.centerY >= 0 && line.centerY <= height * 0.22).map((line) => line.text)
    : (extract?.ocrText ?? "").split(/\r?\n/u)
  return [...new Set(text.map((line) => line.trim()))].filter((line) => line.length > 0 && line.length <= 120).slice(0, 12)
}

/** What a page's parse does not depend on: read fresh on every call. */
type Parsed = Omit<ParsedPage, "staffWidth">

/** Bound cached pages as well as the number and length of their header lines. */
const CACHE_LIMIT = 20_000
const cache = new Map<string, Parsed>()

function remember(key: string, parsed: Parsed) {
  cache.set(key, parsed)
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

/** Forget every kept parse. For tests. */
export function clearPageEvidenceCache() {
  cache.clear()
}

/** The parse of every page in `fileIds` whose OCR is done. */
export async function readPageEvidence(fileIds: string[]): Promise<Map<string, ParsedPage>> {
  if (fileIds.length === 0) return new Map()
  // The keys first, without the stored OCR: most pages are known already.
  // staffWidth is written later by the music pass without a new updatedAt,
  // so it is read here every time and never kept.
  const runs = await db
    .select({
      id: stageRuns.id,
      fileId: stageRuns.fileId,
      updatedAt: stageRuns.updatedAt,
      staffWidth: sql<unknown>`${stageRuns.result}->'staffWidth'`,
    })
    .from(stageRuns)
    .where(and(inArray(stageRuns.fileId, fileIds), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")))
  const keyOf = (run: { id: string; updatedAt: Date }) => `${run.id} ${run.updatedAt.getTime()}`
  const missing = runs.filter((run) => !cache.has(keyOf(run))).map((run) => run.id)
  if (missing.length > 0) {
    const fresh = await parseRuns(missing)
    for (const run of runs) {
      const parsed = fresh.get(run.id)
      if (parsed) remember(keyOf(run), parsed)
    }
  }
  const out = new Map<string, ParsedPage>()
  for (const run of runs) {
    const parsed = run.fileId ? cache.get(keyOf(run)) : undefined
    if (!run.fileId || !parsed) continue
    // Touch it, so the pages still in use are the last to be dropped.
    cache.delete(keyOf(run))
    cache.set(keyOf(run), parsed)
    const staffWidth = run.staffWidth
    out.set(run.fileId, { ...parsed, staffWidth: typeof staffWidth === "number" && staffWidth > 0 ? staffWidth : null })
  }
  return out
}

function numberedPart(page: ParseResult): boolean | null {
  if (page.flexPart !== undefined) return true
  const firstPage = (page.instruments[0]?.pageIndex ?? 1) === 1
  return page.pageType === "instrument" && firstPage ? false : null
}

/** Run id → the parse of that extract run's stored OCR. */
async function parseRuns(runIds: string[]): Promise<Map<string, Parsed>> {
  const extractRuns = await db
    .select({ id: stageRuns.id, result: stageRuns.result })
    .from(stageRuns)
    .where(inArray(stageRuns.id, runIds))
  const stored = extractRuns.flatMap((run) => (run.result ? [{ fileId: run.id, result: run.result as StoredExtract }] : []))
  const parsed = await executeParseStage({
    files: stored.map(({ fileId, result: r }) => ({
      fileId,
      ocrText: r.ocrText ?? "",
      lines: r.lines ?? [],
      rawLines: r.rawLines,
      pageHeight: r.pageHeight ?? 0,
      detectedClef: r.detectedClef,
      turnedLines: r.turnedLines,
    })),
  })
  const extracts = new Map(stored.map(({ fileId, result }) => [fileId, result]))
  return new Map(
    parsed.results.map((r): [string, Parsed] => {
      const extract = extracts.get(r.fileId)
      const rawLines = extract?.rawLines ?? []
      const pageHeight = extract?.pageHeight ?? 0
      return [
        r.fileId,
        {
          title: r.parseResult.title,
          pageType: r.parseResult.pageType,
          arrangers: r.parseResult.credits.arrangers,
          composers: r.parseResult.credits.composers,
          voiceIds:
            r.parseResult.pageType === "instrument" && r.parseResult.instruments.length === 1
              ? r.parseResult.instruments.map((instrument) => voiceNameId({ ...instrument, part: r.parseResult.flexPart }))
              : [],
          credited: hasAnyCredit(r.parseResult.credits),
          fingerprints: [...footerFingerprints(rawLines, pageHeight), ...marginFingerprints(extract?.marginLines ?? [])],
          runningTitles: runningTitles(rawLines, pageHeight),
          headerLines: readHeaderLines(extract),
          numberedPart: numberedPart(r.parseResult),
          printedPage:
            r.parseResult.instruments.find((i) => i.pageIndex !== undefined)?.pageIndex ??
            footerPageNumber(rawLines, pageHeight) ??
            marginPageNumber(rawLines, pageHeight) ??
            null,
        },
      ]
    }),
  )
}
