/**
 * Where a page prints its part's name, so the lightbox can point at it
 * (docs/spec.md, *Page review*). The reviewer compares that name with the
 * voice the page is filed under; on page 2 of a part the name is small and
 * not always in the top left corner, and the mark saves the search.
 *
 * It reads the page's stored OCR (the `extract` stage result) with the same
 * parser that filed the page, so nothing new is stored. Pure: no I/O.
 */
import { matchInstruments } from "@notegruva/parser"

export interface PrintedNameMark {
  /** How far down the page the name's line is: 0 at the top, 1 at the bottom. */
  yFrac: number
  /** How far in from the left edge the middle of the line is, in page
   *  heights. The stored OCR knows the page's height but not its width
   *  (`pageWidth` there is only how far right OCR read text), so the side is
   *  worked out against the shape of the image as drawn: `nameSide`. */
  xByHeight: number
}

/**
 * The side of the page the name is nearest, where the mark goes: right when
 * the line's middle is past 62 % of the page's width. `widthByHeight` is the
 * page's width over its height, read off the drawn image.
 */
export function nameSide(mark: PrintedNameMark, widthByHeight: number): "left" | "right" {
  return widthByHeight > 0 && mark.xByHeight / widthByHeight > RIGHT_FROM ? "right" : "left"
}

/** The mark, with the line it points at and the rule that picked the line:
 *  what the diagnose skill's census prints (`ocr-census.mts marks`). */
export interface PrintedNameLine extends PrintedNameMark {
  text: string
  /** `voice`: names the page's voice. `instrument`: names its instrument.
   *  `label`: holds a hand-made voice's label. `top`: the part name the page
   *  prints near its top, which is not the voice it is filed under. */
  by: "voice" | "instrument" | "label" | "top"
}

/** The voice a page is filed under, as far as finding its name needs. */
export interface FiledVoice {
  /** Canonical name; a shared part has its names joined with "+". */
  name: string
  voice?: number | null
  /** The printed label kept for a shared or hand-made voice. */
  label?: string | null
}

interface PlacedLine {
  text: string
  centerX: number
  centerY: number
}

/** A name with no voice that fits is only looked for this near the top. */
const TOP_BAND = 0.3
/** A line whose middle is further right than this is on the right side. */
const RIGHT_FROM = 0.62
/** A hand-made voice's label shorter than this could match any line. */
const MIN_LABEL_LENGTH = 3

/**
 * The lines OCR placed on the page, top first. A line with no `centerX` was
 * read by the vision fallback, or stored before lines had a place: its
 * `centerY` is an even spread down the page, not where the text is, so a mark
 * on it would point at nothing.
 */
function placedLines(list: unknown): PlacedLine[] {
  if (!Array.isArray(list)) return []
  return list
    .flatMap((l): PlacedLine[] => {
      if (typeof l !== "object" || l === null) return []
      const { text, centerX, centerY } = l as { text?: unknown; centerX?: unknown; centerY?: unknown }
      return typeof text === "string" && typeof centerX === "number" && typeof centerY === "number"
        ? [{ text, centerX, centerY }]
        : []
    })
    .sort((a, b) => a.centerY - b.centerY)
}

const fold = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

/** The names a voice goes by: a shared part has several. */
const namesOf = (name: string): string[] => name.split("+").filter(Boolean)

function pickLine(
  lines: PlacedLine[],
  voice: FiledVoice | null,
  pageHeight: number,
  /** Whether a part name near the top may stand in when no line names the
   *  voice. Not among the raw lines: they hold titles and cues too, and
   *  "Trumpet Voluntary" is no part name. */
  topMayStandIn: boolean,
): { line: PlacedLine; by: PrintedNameLine["by"] } | null {
  const named = lines.flatMap((line) => {
    const { entries } = matchInstruments([line.text])
    return entries.length > 0 ? [{ line, entries }] : []
  })
  if (voice) {
    const wanted = new Set(namesOf(voice.name))
    const sameName = (name: string) => namesOf(name).some((n) => wanted.has(n))
    // The line that names this very voice, else one that names its instrument
    // (the voice number is the part of a label OCR most often loses).
    const exact = named.find((n) => n.entries.some((e) => sameName(e.name) && e.voice === voice.voice))
    if (exact) return { line: exact.line, by: "voice" }
    const byName = named.find((n) => n.entries.some((e) => sameName(e.name)))
    if (byName) return { line: byName.line, by: "instrument" }
    // A voice made by hand has a name the parser does not know: its label is
    // the text that was read off the page.
    const label = voice.label ? fold(voice.label) : ""
    if (label.length >= MIN_LABEL_LENGTH) {
      const byLabel = lines.find((line) => fold(line.text).includes(label))
      if (byLabel) return { line: byLabel, by: "label" }
    }
  }
  // No line names the page's voice: point at the part name the page does
  // print, near the top. That is the name the reviewer has to see, since it
  // says another voice than the one the page is filed under (or the page has
  // no voice yet).
  if (!topMayStandIn) return null
  const top = named.find((n) => n.line.centerY / pageHeight <= TOP_BAND)
  return top ? { line: top.line, by: "top" } : null
}

interface MarkablePage {
  /** The page's `extract` stage result, as stored. */
  extract: unknown
  voice: FiledVoice | null
  category?: string | null
}

/**
 * Where the page prints the name of its part, or null when the stored OCR
 * does not place one. A cover or an overview prints many names or none, so it
 * gets no mark.
 */
export function printedNameMark(page: MarkablePage): PrintedNameMark | null {
  const found = printedNameLine(page)
  return found ? { yFrac: found.yFrac, xByHeight: found.xByHeight } : null
}

/** `printedNameMark`, with the line's text and the rule that picked it. */
export function printedNameLine(page: MarkablePage): PrintedNameLine | null {
  if (page.category === "cover" || page.category === "overview" || page.category === "score") return null
  if (typeof page.extract !== "object" || page.extract === null) return null
  const { lines, rawLines, pageHeight } = page.extract as {
    lines?: unknown
    rawLines?: unknown
    pageHeight?: unknown
  }
  if (typeof pageHeight !== "number" || pageHeight <= 0) return null
  // The filtered lines first; a label in the margin or beside the title can be
  // filtered out, and is then only among the raw ones.
  // The raw ones repeat the filtered ones: only the rest is read again.
  const filtered = placedLines(lines)
  const seen = new Set(filtered.map((l) => `${l.centerY}|${l.text}`))
  const picked =
    pickLine(filtered, page.voice, pageHeight, true) ??
    pickLine(placedLines(rawLines).filter((l) => !seen.has(`${l.centerY}|${l.text}`)), page.voice, pageHeight, false)
  if (!picked) return null
  const { line, by } = picked
  const yFrac = line.centerY / pageHeight
  if (yFrac < 0 || yFrac > 1) return null
  return { yFrac, xByHeight: line.centerX / pageHeight, text: line.text, by }
}
