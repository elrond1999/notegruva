/**
 * The order number a Norwegian sheet-music store prints up the left margin of
 * every page it sells as a download: "Ordrenummer 000049457 <buyer> <email>
 * 15. aug. 2025 20:45:30 Lisens til 1 utskrift", turned 90°, small and grey.
 * Every page of one purchase carries the same number, so it ties together
 * pages that read no title (first seen 2026-11-19: 25 of a 147-page printer
 * batch, 6 orders, most of them unsorted).
 *
 * The extract stage stores the margin strips' lines as read
 * (`marginLines`); this reads the number from them, as `footerFingerprints`
 * reads the footer from `rawLines`.
 *
 * Pure: takes the OCR text of the margin strip.
 */

/** A line OCR read in a margin strip, turned upright (extract stage,
 *  `readMarginLines`). */
export interface MarginLine {
  text: string
  /** The page edge the strip was cut from. */
  side: "left" | "right"
  /** The middle of the line, down the page, and how far along the edge it
   *  runs (page pixels). Absent when OCR gave no place, and on lines stored
   *  before 2026-12-11. */
  centerY?: number
  height?: number
}

/** OCR reads these for digits in the faint print: "0n0049457",
 *  "Uuuu1", "1001O5458". */
const DIGIT_MISREADS: Record<string, string> = {
  O: "0", o: "0", U: "0", u: "0", D: "0", n: "0", I: "1", l: "1", "|": "1",
}

/** "Ordrenummer", also with its first letters cut off or misread
 *  ("rdrenummer", "renummer", "Urarenummer", "Urdrenummer"), then the number,
 *  with or without a space. */
const ORDER_LINE = /renummer\s*([0-9OoUuDnIl|]{6,14})(?![0-9])/i

/** Fewer digits than this left after the leading zeros are dropped is no
 *  order number (the store pads them to nine). */
const MIN_DIGITS = 4

/**
 * The order number in a margin strip's OCR text, leading zeros dropped
 * ("000049457" → "49457"), so a number OCR read with one zero less
 * ("00049457") is the same. Undefined when the text holds none.
 */
export function readStoreOrderNumber(text: string): string | undefined {
  const m = text.match(ORDER_LINE)
  if (!m) return undefined
  const digits = m[1].replace(/[OoUuDnIl|]/g, (c) => DIGIT_MISREADS[c] ?? c).replace(/^0+/, "")
  return /^\d+$/.test(digits) && digits.length >= MIN_DIGITS ? digits : undefined
}

/** The store pads its order numbers to this many digits. */
const PRINTED_DIGITS = 9

/** The order number as the store prints it, zeros in front: "000049457". */
export const printedOrderNumber = (orderNumber: string) => orderNumber.padStart(PRINTED_DIGITS, "0")

/** The fingerprint grouping reads: `order:<number>`. */
export const orderFingerprint = (orderNumber: string) => `order:${orderNumber}`

/**
 * The fingerprints a page's margin lines carry: the store's order number,
 * as `order:<number>`, read from each strip's lines joined (Paddle may cut
 * the long line in two). The left strip is read first; a page carries one
 * order, so the first number found is the page's.
 */
export function marginFingerprints(lines: MarginLine[]): string[] {
  for (const side of ["left", "right"] as const) {
    const text = lines
      .filter((l) => l.side === side)
      .map((l) => l.text)
      .join(" ")
    const order = readStoreOrderNumber(text)
    if (order) return [orderFingerprint(order)]
  }
  return []
}
