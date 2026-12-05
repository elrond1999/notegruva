/**
 * Boilerplate-line detection for OCR text similarity.
 *
 * Sheet-music sets share a lot of repeated header / footer text across pages
 * (publisher footers, tempo markings, "arranged by …" credits). When fed to
 * the bigram-Dice similarity used by the dedupe stage, that shared text
 * inflates scores until pages with different musical content but the same
 * boilerplate look like duplicates.
 *
 * This module finds lines that recur across the note set and exposes a way
 * to remove them before similarity scoring runs.
 */

import { normalizeOcrText } from "./similarity.js"

/**
 * Lines shorter than this (after normalization) are not considered as
 * boilerplate candidates. Single-character OCR artifacts like "e" or "o"
 * recur incidentally and would otherwise create noise in the strip set.
 */
const MIN_LINE_LENGTH_FOR_BOILERPLATE = 4

/**
 * Fraction of pages a line must appear on to count as boilerplate.
 * Per-page OCR is unreliable on instrument-part pages: some pages OCR
 * only the music notation, others only the boilerplate header,
 * depending on layout. Even a true page-wide template like "arranged
 * by …" tends to surface in only a third or so of the OCR outputs.
 * The cutoff has to sit well below half for the heuristic to catch
 * it without also catching genuine per-instrument content (which
 * never repeats on more than a handful of voices).
 */
const BOILERPLATE_PAGE_FRACTION = 0.25

/**
 * Minimum number of distinct pages a line must appear on before the
 * frequency rule kicks in. Disables the heuristic on tiny sets (2 pages)
 * where every shared line would otherwise be 100 % frequent.
 */
const MIN_PAGES_FOR_BOILERPLATE = 3

export interface BoilerplateOptions {
  /**
   * Minimum number of input pages before the heuristic runs at all. Defaults
   * to MIN_PAGES_FOR_BOILERPLATE (3). Callers that operate on a homogeneous
   * sub-corpus (where most pages naturally share content) should pass a
   * higher floor to keep legitimate per-page content from being stripped.
   */
  minPages?: number
}

/**
 * Identify normalized OCR lines that recur across enough pages of a note set
 * to be considered template / boilerplate. Each input string is one page's
 * full OCR text. Lines are normalized with the same rules as the similarity
 * function uses, so the returned strings round-trip through stripping.
 */
export function detectBoilerplateLines(
  texts: readonly string[],
  options: BoilerplateOptions = {},
): Set<string> {
  const minPages = options.minPages ?? MIN_PAGES_FOR_BOILERPLATE
  if (texts.length < minPages) return new Set()

  const counts = new Map<string, number>()
  for (const text of texts) {
    const linesOnThisPage = new Set<string>()
    for (const rawLine of text.split(/\r?\n/)) {
      const norm = normalizeOcrText(rawLine)
      if (norm.length < MIN_LINE_LENGTH_FOR_BOILERPLATE) continue
      linesOnThisPage.add(norm)
    }
    for (const line of linesOnThisPage) {
      counts.set(line, (counts.get(line) ?? 0) + 1)
    }
  }

  const minCount = Math.max(
    minPages,
    Math.ceil(texts.length * BOILERPLATE_PAGE_FRACTION),
  )

  const boilerplate = new Set<string>()
  for (const [line, count] of counts) {
    if (count >= minCount) boilerplate.add(line)
  }
  return boilerplate
}

/**
 * Drop any line from `text` whose normalized form is in `boilerplate`.
 * Returns the remaining lines re-joined with newlines. Non-boilerplate
 * lines are preserved verbatim (original casing / punctuation).
 */
export function stripBoilerplateLines(
  text: string,
  boilerplate: Set<string>,
): string {
  if (boilerplate.size === 0) return text
  const kept: string[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const norm = normalizeOcrText(rawLine)
    if (norm.length === 0 || !boilerplate.has(norm)) {
      kept.push(rawLine)
    }
  }
  return kept.join("\n")
}
