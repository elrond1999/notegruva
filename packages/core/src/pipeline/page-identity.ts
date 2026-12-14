/**
 * What a page prints that says which printed page it is: the numbered titles
 * over its songs or movements, and its part lines. Two pages that differ
 * there are never two scans of one page, however alike their images and
 * their text are. The dedupe stage and voice dedupe both ask
 * `pageDifference` before any match (docs/spec/processing-pipeline.md,
 * *Dedupe*).
 *
 * Why: every page of one part of a song book has the same layout, and two
 * parts of one arrangement often print the same words but for a number. The
 * 9x8 dHash cannot tell such pages apart, so one hid the other (108 of 2,984
 * duplicate links in production on 2026-12-10).
 *
 * The rules only ever keep two pages apart. Where a page reads no numbered
 * title or no label, they say nothing and the pair is compared as before.
 */
import { movementNumber, parse, readCutLabel, type InstrumentEntry } from "@notegruva/parser"
import { pickPageInstrument } from "./stages/analyze-stage.js"

/** The text of a page, as the extract run stored it. */
export interface PageText {
  /** Every line OCR read on the page, top to bottom (`rawLines`). */
  rawLines: readonly string[]
  /** The header text (`ocrText`). */
  ocrText: string
  /** The page's parsed instruments when the caller has them. Else they are
   *  parsed here, the way `buildDedupeInputs` does. */
  instruments?: InstrumentEntry[]
}

/** A part line, taken apart into what may differ between two parts. */
interface PartLine {
  /** The folded line. */
  text: string
  /** The line without its numbers, clef word and bracket word. */
  base: string
  /** Every digit of the line, in order. */
  digits: string
  clef?: "treble" | "bass"
  /** The word in brackets: "high" of "Mallets (high)". */
  bracket?: string
  /** The instruments a cut label may be ("ARITONE SAXOPHONE": the baritone
   *  saxophone), from `readCutLabel`. */
  cutNames?: readonly string[]
}

export interface PageIdentity {
  /** The numbers of the page's numbered titles: "#11", "rIV". */
  titleNumbers: ReadonlySet<string>
  /** The line the page's own label was read from, as OCR read the whole
   *  line: "1 Trombone Bb", "PART 4 F Horn", "RITONE T.C." (a label the
   *  scanner cut). */
  label?: PartLine
  /** The flex part line as name|number|key: "part|3|c", "super part||f",
   *  "part|4|" for a bare "PART 4". */
  flexPart?: string
  /** Every line of the page, folded. */
  lines: readonly string[]
}

export type PageDifference = "numbered-titles" | "part-lines"

/** A numbered title counts when its name holds a word this long: "2. x" and
 *  "1. A" are marks in the music, not titles. */
const TITLE_WORD = /\p{L}{3,}/u

/** How far down the page a part line is looked for, in lines. */
const HEADER_LINES = 12

/** "Part 3 in C", "Soloist 1 in Bb", "Super Part in F", "Aspirant Solo 2 in
 *  C": a part of a flex arrangement, where numbered parts can be played by
 *  several instruments. One word may stand in front. */
const FLEX_PART = /^((?:[a-z]+ )?(?:super ?part|part|soloist|solo))\s*(\d{1,2}[a-z]?)?\s+in\s+(c|bb|b|eb|es|f|g|ab|a|d)(?![a-z])/

/** "PART 4" on a line of its own, over the instrument's name. A page marker
 *  may follow ("Part 7 - 2"). */
const BARE_PART = /^part\s*(\d{1,2}[a-z]?)(?:\s*[-–]\s*\d{1,2})?$/

/** "T.C." and "B.C.": the two ways a baritone or euphonium part is written. */
const CLEF_WORD = /\b(?:(t\.? ?c\.?|treble(?: clef)?)|(b\.? ?c\.?|bass clef))(?![a-z])/

/** A number with its ordinal ending: "1st", "2nd", "1e", "2de". */
const NUMBER = /\d+(?:st|nd|rd|th|ste|de|er|re|e)?(?![a-z])/g

const BRACKET = /[([]([^)\]]*)[)\]]/

function fold(line: string): string {
  return line
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/♭/g, "b")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: a.length + 1 }, (_, i) => i)
  for (let j = 1; j <= b.length; j++) {
    let diagonal = row[0]
    row[0] = j
    for (let i = 1; i <= a.length; i++) {
      const above = row[i]
      row[i] = Math.min(row[i] + 1, row[i - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return row[a.length]
}

const without = (line: string, match: RegExpExecArray): string =>
  `${line.slice(0, match.index)} ${line.slice(match.index + match[0].length)}`

function readPartLine(folded: string): PartLine {
  let rest = folded
  const clefWord = CLEF_WORD.exec(rest)
  const clef = clefWord ? (clefWord[1] ? "treble" : "bass") : undefined
  if (clefWord) rest = without(rest, clefWord)
  const inBrackets = BRACKET.exec(rest)
  const word = inBrackets?.[1].replace(/[^a-z]/g, "") ?? ""
  const bracket = word.length >= 2 ? word : undefined
  if (inBrackets && bracket) rest = without(rest, inBrackets)
  const cutNames = readCutLabel(folded)?.names
  return {
    ...(cutNames ? { cutNames } : {}),
    text: folded,
    digits: rest.replace(/\D/g, ""),
    base: rest.replace(NUMBER, "#").replace(/[^a-z#]+/g, " ").trim(),
    ...(clef ? { clef } : {}),
    ...(bracket ? { bracket } : {}),
  }
}

/** OCR reads one line a little differently on two scans. */
function alike(a: string, b: string): boolean {
  if (a.length < 3 || b.length < 3) return false
  return editDistance(a, b) <= Math.max(1, Math.floor(Math.max(a.length, b.length) * 0.15))
}

/**
 * Two label lines that are the same but for a number ("PART 3" and "PART 4",
 * "1e Trombone" and "2e Trombone"), a clef word ("T.C." and "B.C.") or a word
 * in brackets ("(high)" and "(low)"), or two cut labels of different
 * instruments.
 */
function partLinesDiffer(a: PartLine, b: PartLine): boolean {
  // Two cut labels that can be no same instrument ("ARITONE SAXOPHONE" and
  // "ENOR SAXOPHONE", which the parser both reads as a plain saxophone).
  if (a.cutNames && b.cutNames && !a.cutNames.some((n) => b.cutNames!.includes(n))) return true
  if (!alike(a.base, b.base)) return false
  const sameShape = a.digits.length === b.digits.length && a.digits.length > 0 && a.digits.length <= 2
  if (sameShape && a.digits !== b.digits) return true
  if (a.clef && b.clef && a.clef !== b.clef) return true
  return a.bracket !== undefined && b.bracket !== undefined && editDistance(a.bracket, b.bracket) > 1
}

/** Whether the page prints this label line too. A score page and an
 *  instrument list print many labels, and which one is read as the page's
 *  own is chance: such a line says nothing about the page. */
function prints(page: PageIdentity, label: PartLine): boolean {
  return page.lines.some((line) => {
    if (line.includes(label.text)) return true
    if (Math.abs(line.length - label.text.length) > 2) return false
    const other = readPartLine(line)
    return (
      other.digits === label.digits &&
      other.clef === label.clef &&
      other.bracket === label.bracket &&
      editDistance(other.base, label.base) <= 1
    )
  })
}

function flexPartOf(lines: readonly string[]): string | undefined {
  const found = new Set<string>()
  for (const line of lines.slice(0, HEADER_LINES)) {
    const m = FLEX_PART.exec(line)
    if (m) found.add(`${m[1].replace("superpart", "super part")}|${m[2] ?? ""}|${m[3] === "es" ? "eb" : m[3]}`)
    const bare = m ? null : BARE_PART.exec(line)
    if (bare) found.add(`part|${bare[1]}|`)
  }
  // Two different ones: a flex score or a list of the parts, not one part.
  return found.size === 1 ? [...found][0] : undefined
}

/**
 * The line of the page the label was read from. The parser's `raw` is that
 * line without a count in front ("1 Trombone Bb" reads as "Trombone Bb", and
 * the 1 is what tells it from "2 Trombone Bb"), or the label joined with the
 * lines under it ("Percussion II - 2" and a bar count "(4)"): what OCR read
 * on the label's own line is the page's part line.
 */
function labelLineOf(lines: readonly string[], raw: string): string {
  const label = fold(raw)
  if (!label) return ""
  let line: string | undefined
  for (const l of lines) if (l.includes(label) && (line === undefined || l.length < line.length)) line = l
  if (line !== undefined) return line
  for (const l of lines) {
    if (label.startsWith(l) && /[a-z]{3}/.test(l) && (line === undefined || l.length > line.length)) line = l
  }
  return line ?? label
}

/** A label the scanner cut at the left edge ("RITONE T.C."), which the
 *  parser reads as no instrument. */
function cutLabelLine(rawLines: readonly string[]): string {
  const line = rawLines.slice(0, HEADER_LINES).find((l) => readCutLabel(l) !== undefined)
  return line === undefined ? "" : fold(line)
}

/** Read what the two rules need from a page's text. */
export function readPageIdentity(page: PageText): PageIdentity {
  const titleNumbers = new Set<string>()
  for (const line of page.rawLines) {
    const title = movementNumber(line)
    if (title && TITLE_WORD.test(title.name)) titleNumbers.add(title.number)
  }
  const lines = page.rawLines.map(fold).filter((l) => l.length > 0)
  const rawText = page.rawLines.join("\n")
  const instruments =
    page.instruments ?? parse(page.ocrText, undefined, undefined, rawText ? { text: rawText } : undefined).instruments
  const own = pickPageInstrument(instruments)
  const labelLine = own ? labelLineOf(lines, own.raw) : cutLabelLine(page.rawLines)
  const flexPart = flexPartOf(lines)
  return {
    titleNumbers,
    lines,
    ...(labelLine ? { label: readPartLine(labelLine) } : {}),
    ...(flexPart ? { flexPart } : {}),
  }
}

/**
 * Why two pages cannot be two scans of one printed page, or undefined when
 * what they print does not say.
 *
 * - `numbered-titles`: both read at least one numbered title ("11. O Holy
 *   Night", "IV Another Kind of Harmony") and they share no number. A page
 *   can hold two or three songs, so one shared number is enough to compare
 *   them as before.
 * - `part-lines`: both read a flex part line ("Part 3 in C", "PART 4") and
 *   the name, number or key differs, or their own label lines differ in a
 *   number, a clef word or a word in brackets and neither page prints the
 *   other's label.
 */
export function pageDifference(a: PageIdentity, b: PageIdentity): PageDifference | undefined {
  if (a.titleNumbers.size > 0 && b.titleNumbers.size > 0) {
    let shared = false
    for (const n of a.titleNumbers) if (b.titleNumbers.has(n)) shared = true
    if (!shared) return "numbered-titles"
  }
  if (a.flexPart !== undefined && b.flexPart !== undefined && a.flexPart !== b.flexPart) return "part-lines"
  if (!a.label || !b.label || a.label.text === b.label.text) return undefined
  if (!partLinesDiffer(a.label, b.label)) return undefined
  return prints(b, a.label) || prints(a, b.label) ? undefined : "part-lines"
}
