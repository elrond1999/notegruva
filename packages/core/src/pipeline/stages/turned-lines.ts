import { getImageOps } from "@notegruva/image"
import type { PaddleLine } from "@notegruva/ocr"
import type { TurnedLine } from "@notegruva/parser"

/** The turns read besides the page as it stands. 90 turns the page clockwise,
 *  which stands text that reads bottom to top upright. */
export const TURNS = [90, -90, 180] as const

/**
 * Where a box read on the turned page stands on the upright page. The page is
 * `width` x `height` upright. Turned 90 (clockwise), an upright point (x, y)
 * lands at (height - y, x); turned -90 at (y, width - x); turned 180 at
 * (width - x, height - y). This undoes that. `height` of the result is the
 * line's thickness, as for a line read across.
 */
export function uprightPlace(
  box: number[][],
  turn: TurnedLine["turn"],
  width: number,
  height: number,
): Pick<TurnedLine, "centerX" | "centerY" | "height"> {
  const xs = box.map(([x]) => x)
  const ys = box.map(([, y]) => y)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const thickness = Math.max(...ys) - Math.min(...ys)
  const [x, y] =
    turn === 90 ? [cy, height - cx] : turn === -90 ? [width - cy, cx] : [width - cx, height - cy]
  return { centerX: Math.round(x), centerY: Math.round(y), height: Math.round(thickness) }
}

/**
 * Read the page turned 90°, -90° and 180°: text printed in another direction
 * than across, such as staff labels printed on their side down a score. The
 * page's own OCR reads only text that runs across. Every line read is
 * returned as read, with its place on the upright page; what it means is the
 * parser's. A pass on a page with no such text reads the music as letters,
 * so these lines are kept apart from the page's own.
 */
export async function readTurnedLines(
  page: Buffer,
  runOcr: (input: Buffer) => Promise<PaddleLine[]>,
): Promise<TurnedLine[]> {
  const ops = getImageOps()
  const { width, height } = await ops.metadata(page)
  if (!(width > 0) || !(height > 0)) return []
  const read = await Promise.all(
    TURNS.map(async (turn) => {
      const lines = await runOcr(await ops.rotate(page, turn === -90 ? 270 : turn))
      return lines
        .filter((l) => l.text.trim() !== "")
        .map((l): TurnedLine => ({ text: l.text, turn, ...(l.box ? uprightPlace(l.box, turn, width, height) : {}) }))
    }),
  )
  return read.flat()
}
