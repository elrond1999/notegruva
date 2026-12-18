/**
 * Where the lines of a page stand on its image, for marking them in the
 * lightbox (lib/text-gather.ts). Pure.
 */
import type { OcrLine } from "@notegruva/core/pipeline"
import { printedOrderNumber, readStoreOrderNumber, type MarginLine } from "@notegruva/parser"
import type { GatherLine } from "@/lib/text-gather-types"

type PlacedText = Pick<GatherLine, "text" | "box">

/** A letter's width against its line's height, for a line stored without its
 *  start and end. */
const LETTER_WIDTH = 0.5
/** How wide a margin line is marked: the strip it was read from. */
const MARGIN_WIDTH = 0.06

const clamp = (n: number) => Math.min(1, Math.max(0, n))

function box(left: number, top: number, right: number, bottom: number): GatherLine["box"] {
  const l = clamp(left)
  const t = clamp(top)
  return { left: l, top: t, width: clamp(right) - l, height: clamp(bottom) - t }
}

/** A line across the page. One with no place (the vision fallback) is left out:
 *  a mark on it would point at nothing. */
function acrossPage(line: OcrLine, size: { width: number; height: number }): PlacedText[] {
  if (line.centerX === undefined || !(line.height > 0)) return []
  const half = (line.text.length * line.height * LETTER_WIDTH) / 2
  const left = line.left ?? line.centerX - half
  const right = line.right ?? line.centerX + half
  return [
    {
      text: line.text,
      box: box(
        left / size.width,
        (line.centerY - line.height / 2) / size.height,
        right / size.width,
        (line.centerY + line.height / 2) / size.height,
      ),
    },
  ]
}

/**
 * The lines up one edge. A store's order line names its buyer, who must never
 * reach the browser (`extractForBrowser`), and OCR may cut that line in two. So
 * an edge with an order number gives one line with the number and nothing else.
 */
function upEdge(lines: MarginLine[], side: MarginLine["side"], size: { height: number }): PlacedText[] {
  const own = lines.filter((l) => l.side === side)
  const edge = (text: string, top: number, bottom: number): PlacedText => ({
    text,
    box: box(side === "left" ? 0 : 1 - MARGIN_WIDTH, top, side === "left" ? MARGIN_WIDTH : 1, bottom),
  })
  const placed = own.flatMap((l) =>
    l.centerY !== undefined && l.height !== undefined
      ? [{ text: l.text, top: (l.centerY - l.height / 2) / size.height, bottom: (l.centerY + l.height / 2) / size.height }]
      : [],
  )
  const order = readStoreOrderNumber(own.map((l) => l.text).join(" "))
  if (order) {
    if (placed.length === 0) return []
    const top = Math.min(...placed.map((l) => l.top))
    const bottom = Math.max(...placed.map((l) => l.bottom))
    return [edge(`Ordrenummer ${printedOrderNumber(order)}`, top, bottom)]
  }
  // An email address without a readable number is still a buyer's line.
  if (own.some((l) => l.text.includes("@") || /lisens/i.test(l.text))) return []
  return placed.map((l) => edge(l.text, l.top, l.bottom))
}

export function gatherLineBoxes(
  lines: OcrLine[],
  margin: MarginLine[],
  size: { width: number; height: number },
): PlacedText[] {
  return [
    ...lines.flatMap((line) => acrossPage(line, size)),
    ...upEdge(margin, "left", size),
    ...upEdge(margin, "right", size),
  ].filter((l) => l.box.width > 0 && l.box.height > 0)
}
