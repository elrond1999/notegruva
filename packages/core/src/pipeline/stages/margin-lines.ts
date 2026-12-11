import { getImageOps } from "@notegruva/image"
import type { PaddleLine } from "@notegruva/ocr"
import type { MarginLine } from "@notegruva/parser"

/**
 * The share of the page's width each margin strip takes. A store's order
 * line sat in the outer 2 to 4% of the cleaned pages of 2026-11-19; 6% keeps
 * it whole on a page cropped a little wider, and still holds no staff text.
 */
const MARGIN_STRIP = 0.06

/**
 * Where a line of an upright strip stands down the page. Turned clockwise, the
 * left strip's bottom comes first; turned the other way, the right one's top.
 */
function alongEdge(
  box: number[][] | undefined,
  side: MarginLine["side"],
  pageHeight: number,
): Pick<MarginLine, "centerY" | "height"> {
  if (!box) return {}
  const xs = box.map(([x]) => x)
  const start = Math.min(...xs)
  const end = Math.max(...xs)
  const middle = (start + end) / 2
  return { centerY: side === "left" ? pageHeight - middle : middle, height: end - start }
}

/**
 * OCR the page's side margins on their own: text printed up the edge, turned
 * 90°, such as the order line a sheet-music store prints on every page it
 * sells ("Ordrenummer 000049457 ..."). Paddle reads none of it on the whole
 * page (it reads lines across, and the print is small and grey). So each
 * strip is cut out and turned upright first, then read: the left strip
 * turned clockwise (the line reads bottom to top), the right one the other
 * way (a page scanned upside down and turned by the orient stage).
 *
 * Returns every line read, as read. What they mean is the parser's
 * (`marginFingerprints`), as the footer's is. About 90 ms a page for both
 * strips (2026-11-20, a 3200 px wide page on a laptop).
 */
export async function readMarginLines(
  page: Buffer,
  runOcr: (input: Buffer) => Promise<PaddleLine[]>,
): Promise<MarginLine[]> {
  const ops = getImageOps()
  const { width, height } = await ops.metadata(page)
  const stripWidth = Math.round(width * MARGIN_STRIP)
  if (stripWidth < 1 || height < 1) return []
  const sides = [
    { side: "left" as const, left: 0, turn: 90 },
    { side: "right" as const, left: width - stripWidth, turn: 270 },
  ]
  const read = await Promise.all(
    sides.map(async ({ side, left, turn }) => {
      const strip = await ops.extract(page, { left, top: 0, width: stripWidth, height })
      const lines = await runOcr(await ops.rotate(strip, turn))
      return lines
        .filter((l) => l.text.trim() !== "")
        .map((l): MarginLine => ({ text: l.text, side, ...alongEdge(l.box, side, height) }))
    }),
  )
  return read.flat()
}
