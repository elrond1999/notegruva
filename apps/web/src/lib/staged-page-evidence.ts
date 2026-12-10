/**
 * What the parser reads on pages no analysis has seen yet: the title, page
 * type, credits, fingerprints (footer, and a store's order number in the
 * margin) and running titles (the song's name in the small line beside the
 * page number), from each page's stored OCR (the extract stage's result). Batch grouping sorts a batch by it
 * (lib/ingest-grouping.ts), and the staging area suggests places for its
 * pages by it (lib/staging-suggestions.ts). Parsing is cheap (under 1 ms a
 * page, measured over 2,329 pages on 2026-11-17), so it is done on demand
 * and stored nowhere.
 */
import { db } from "@/db/index"
import { stageRuns } from "@/db/schema"
import type { OcrLine, PageEvidence } from "@notegruva/core/pipeline"
import { hasAnyCredit, runningTitles } from "@notegruva/core/pipeline"
import { executeParseStage } from "@notegruva/core/pipeline/stages/parse-stage"
import { footerFingerprints, marginFingerprints, type Clef, type MarginLine } from "@notegruva/parser"
import { and, eq, inArray } from "drizzle-orm"

export interface ParsedPage {
  title: string
  pageType: PageEvidence["pageType"]
  arrangers: string[]
  credited: boolean
  fingerprints: string[]
  runningTitles: string[]
}

interface StoredExtract {
  ocrText?: string
  lines?: OcrLine[]
  rawLines?: OcrLine[]
  pageHeight?: number
  detectedClef?: Clef
  marginLines?: MarginLine[]
}

/** The parse of every page in `fileIds` whose OCR is done. */
export async function readPageEvidence(fileIds: string[]): Promise<Map<string, ParsedPage>> {
  if (fileIds.length === 0) return new Map()
  const extractRuns = await db
    .select({ fileId: stageRuns.fileId, result: stageRuns.result })
    .from(stageRuns)
    .where(and(inArray(stageRuns.fileId, fileIds), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")))
  const stored = extractRuns.flatMap((run) =>
    run.fileId && run.result ? [{ fileId: run.fileId, result: run.result as StoredExtract }] : [],
  )
  const parsed = await executeParseStage({
    files: stored.map(({ fileId, result: r }) => ({
      fileId,
      ocrText: r.ocrText ?? "",
      lines: r.lines ?? [],
      rawLines: r.rawLines,
      pageHeight: r.pageHeight ?? 0,
      detectedClef: r.detectedClef,
    })),
  })
  const footers = new Map(
    stored.map(({ fileId, result: r }): [string, string[]] => [
      fileId,
      [...footerFingerprints(r.rawLines ?? [], r.pageHeight ?? 0), ...marginFingerprints(r.marginLines ?? [])],
    ]),
  )
  const running = new Map(
    stored.map(({ fileId, result: r }): [string, string[]] => [fileId, runningTitles(r.rawLines ?? [], r.pageHeight ?? 0)]),
  )
  return new Map(
    parsed.results.map((r) => [
      r.fileId,
      {
        title: r.parseResult.title,
        pageType: r.parseResult.pageType,
        arrangers: r.parseResult.credits.arrangers,
        credited: hasAnyCredit(r.parseResult.credits),
        fingerprints: footers.get(r.fileId) ?? [],
        runningTitles: running.get(r.fileId) ?? [],
      },
    ]),
  )
}
