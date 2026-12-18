import { parse, type Clef, type LineGeometry, type ParseResult, type TurnedLine } from "@notegruva/parser"
import type { OcrLine } from "./extract-stage.js"

export interface ParseFileInput {
  fileId: string
  ocrText: string
  lines: OcrLine[]
  /** Denoised OCR lines before spatial filtering. Used for instrument matching
   *  on conductor-score pages where instrument labels sit inside music regions. */
  rawLines?: OcrLine[]
  pageHeight: number
  /** Clef detected by template matching against the staff system. Used as a
   *  fallback when the OCR text doesn't carry a clef disambiguator. */
  detectedClef?: Clef
  /** Lines OCR read with the page turned (extract stage, `turnedLines`). */
  turnedLines?: TurnedLine[]
}

export interface ParseFileResult {
  fileId: string
  parseResult: ParseResult
}

export interface ParseStageInput {
  files: ParseFileInput[]
}

export interface ParseStageOutput {
  results: ParseFileResult[]
}

function lineGeometry(lines: OcrLine[]): LineGeometry {
  return {
    centerX: lines.map((l) => l.centerX),
    centerY: lines.map((l) => l.centerY),
    heights: lines.map((l) => l.height),
  }
}

/**
 * Parse one page the way the parse stage does: lineHeights and yPositions
 * rebuilt from its OcrLine data, and its rawLines (denoised but spatially
 * unfiltered) as the instrument source, so the parser finds instrument labels
 * that music-region / bottom-half filtering removed (e.g. on conductor-score
 * pages). The dedupe stage's caller uses it too, to know a score page before
 * the analysis has run (apps/web/src/lib/dedupe-inputs.ts).
 */
export function parsePageFile(file: ParseFileInput): ParseResult {
  const heights = file.lines.map((l) => l.height)
  const yPositions =
    file.pageHeight > 0
      ? file.lines.map((l) => l.centerY / file.pageHeight)
      : undefined

  // Build instrument source from raw (spatially unfiltered) lines when available
  const instrumentSource = file.rawLines
    ? {
      text: file.rawLines.map((l) => l.text).join("\n"),
      lineHeights: file.rawLines.map((l) => l.height),
      lineYPositions: file.pageHeight > 0
        ? file.rawLines.map((l) => l.centerY / file.pageHeight)
        : undefined,
      geometry: lineGeometry(file.rawLines),
      ...(file.turnedLines ? { turnedLines: file.turnedLines.map((l) => l.text) } : {}),
    }
    : undefined

  return parse(
    file.ocrText,
    heights,
    yPositions,
    instrumentSource,
    file.detectedClef,
    lineGeometry(file.lines),
  )
}

/**
 * Parse stage: runs at the note-set level after dedupe and calls the parser
 * for each file (`parsePageFile`).
 */
export async function executeParseStage(
  input: ParseStageInput,
): Promise<ParseStageOutput> {
  const results: ParseFileResult[] = input.files.map((file) => ({
    fileId: file.fileId,
    parseResult: parsePageFile(file),
  }))
  return { results }
}
