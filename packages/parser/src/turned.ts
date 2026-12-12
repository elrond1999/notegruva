import type { InstrumentEntry } from "./types.js"
import { matchInstruments } from "./instruments.js"
import { getInstrumentGroup } from "./groups.js"

/** A line OCR read with the page turned (extract stage, `readTurnedLines`):
 *  text that does not run across the upright page. */
export interface TurnedLine {
  text: string
  /** How far the page was turned to read it: 90 (clockwise) reads text that
   *  runs bottom to top, -90 top to bottom, 180 upside down. */
  turn: 90 | -90 | 180
  /** The middle of the line on the upright page, and its thickness (page
   *  pixels). Absent when OCR gave no place. */
  centerX?: number
  centerY?: number
  height?: number
}

/** A score names at least this many instruments at its staves. */
const MIN_TURNED_LABELS = 3

/**
 * The instruments a page's turned lines name when they are a score's staff
 * labels printed on their side: three or more different instruments, not all
 * of them percussion (a percussion part lists its own equipment). Empty
 * otherwise. Each line is matched on its own, since OCR reads several labels
 * that stand in one row as one line ("Eb SAXES CLARS FL."). A turned pass on
 * a page without such text reads the music as letters, so an instrument
 * named once among that noise is not enough.
 */
export function turnedStaffLabels(lines: readonly string[]): InstrumentEntry[] {
  const entries = lines.flatMap(lineLabels)
  const names = new Set(entries.map((e) => e.name))
  if (names.size < MIN_TURNED_LABELS) return []
  if (entries.every((e) => getInstrumentGroup(e.name) === "slagverk")) return []
  return entries
}

/**
 * The instruments one turned line names. A row of labels read as one line
 * ("BASS BAR. TROMBONES HORNS") names one instrument read whole, so each word
 * is read on its own too, and the reading that names more instruments wins.
 * Read whole wins a tie: "Bass Drum" is one instrument, not a tuba.
 */
function lineLabels(line: string): InstrumentEntry[] {
  const whole = matchInstruments([line])
  const words = matchInstruments(line.split(/\s+/).filter((w) => w !== ""))
  return words.distinctNames > whole.distinctNames ? words.entries : whole.entries
}
