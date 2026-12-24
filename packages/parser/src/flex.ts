import { stripSymbolTokens } from "./instruments.js"

/**
 * Which part of a flex arrangement a sheet plays: "1" to "9", "super" for the
 * beginners' part, "solo 1" for a numbered soloist. Music "for any band" has
 * numbered parts, each printed for many instruments, so a part and an
 * instrument together make a voice. See docs/spec/processing-pipeline.md,
 * *Flex sets*.
 */
export type FlexPart = string

/** The part is printed in this top share of the page. */
const PART_TOP_SHARE = 0.3

const KEY = "(?:[ACDFG]|[BE](?:b|♭|h)?)"

/** "Super Part in F" */
const SUPER_PART = /^\W*super\s?part\b/iu

/** "Soloist 2", and "Aspirant Solo 2 in Eb": a solo part for the band's
 *  beginners (Norwegian "aspirant"), printed with a flex edition. */
const SOLOIST = /^\W*(?:soloist|aspirant\s?solo)\s*([1-9])(?!\d)/iu

/** "Part 3 in F", "Part 1, Bb", "Part 7a in C (opt.)", "PART 3", "Part 7 - 2" */
const NUMBERED_PART = new RegExp(
  `^\\W*part\\s*([1-9lI])[a-c]?(?:\\s*(?:in\\s*|,\\s*)${KEY}(?![\\p{L}♭]).*|\\s*(?:[-–]\\s*\\d{1,2})?\\W*)$`,
  "iu",
)

/** "3 in C", "3 in Eb ((2nd) Alto Saxophone / (1st) Eb Horn)" */
const PART_IN_KEY = new RegExp(`^\\W*([1-9lI])\\s*in\\s*${KEY}(?![\\p{L}♭])(?=\\s*(?:\\W*$|[(/]))`, "iu")

function partOfLine(line: string): FlexPart | undefined {
  if (SUPER_PART.test(line)) return "super"
  const soloist = SOLOIST.exec(line)?.[1]
  if (soloist) return `solo ${soloist}`
  const number = (NUMBERED_PART.exec(line) ?? PART_IN_KEY.exec(line))?.[1]
  // OCR reads the number 1 as "l" or "I".
  return number?.replace(/[lI]/, "1")
}

/**
 * The part a page prints in its header, or undefined. A page that prints two
 * different ones gives none: a flex score prints them all down its staves.
 * Read on every page; whether the set is flexible music at all is for the
 * analyze stage to decide, since a stray "3 in C" can stand on any page.
 */
export function readFlexPart(lines: readonly string[], yPositions?: readonly number[]): FlexPart | undefined {
  const parts = new Set(
    lines.flatMap((line, i) => {
      if (yPositions && yPositions[i] > PART_TOP_SHARE) return []
      const part = partOfLine(stripSymbolTokens(line).trim())
      return part ? [part] : []
    }),
  )
  if (parts.size !== 1) return undefined
  const [part] = parts
  return part
}

/** The number of a numbered part; undefined for Super Part and soloists,
 *  which are extras that no set has to hold. */
export function flexPartNumber(part: FlexPart): number | undefined {
  return /^[1-9]$/.test(part) ? Number(part) : undefined
}

/** The part as its publisher prints it: "Part 4", "Super Part", "Soloist 1". */
export function flexPartTitle(part: FlexPart): string {
  if (part === "super") return "Super Part"
  const soloist = /^solo ([1-9])$/.exec(part)?.[1]
  return soloist ? `Soloist ${soloist}` : `Part ${part}`
}

/** Sort order: the numbered parts, then Super Part, then the soloists. */
export function compareFlexParts(a: FlexPart, b: FlexPart): number {
  const rank = (part: FlexPart) => flexPartNumber(part) ?? (part === "super" ? 10 : 11)
  return rank(a) - rank(b) || a.localeCompare(b)
}
