/**
 * Movement titles: the title of one movement of a suite or medley, or of one
 * song of a song book, as it is printed over that movement inside a part.
 * A page that reads one belongs to a bigger piece, and the line is not that
 * piece's name.
 *
 * Three shapes, measured on every page title in production on 2026-11-21
 * (138 pages, all of them movements, no real title among them):
 *
 * - a number and a dot: "9. Kling", "17. We Wish You A Merry Christmas"
 *   (the songs of a Christmas book), "4. Sangen fra Nord" (a suite);
 * - a roman numeral of two letters or more, or one with a dot or a dash:
 *   "VI More Like a Canon", "I. Allegro", "II - Another Melody". A bare "I"
 *   or "V" starts real titles ("I Will Follow Him");
 * - a whole line in quotes, with or without a credit after it:
 *   "“O (from O)" - Composed by BENOIT JUTRAS", the way a medley names the
 *   song a passage is from.
 *
 * "17. mai" is a title: a day and a month.
 */

const MONTH_AFTER_DAY =
  /^(?:jan|feb|mar|apr|mai|may|jun|jul|aug|sep|okt|oct|nov|des|dec)[\p{L}]*\.?$/iu

const NUMBERED = /^(\d{1,2})\.\s*(\p{L}.*)$/u
/** A numeral, then a dot, colon or dash, or just a space, then a word. */
const ROMAN = /^([IVX]{1,5})(?:\s*([.:\-–—])\s*|\s+)(\p{Lu}[\p{L}'’].*)$/u
const ROMAN_NUMERAL = /^X{0,2}(?:IX|IV|V?I{0,3})$/
const QUOTED = /^[“”"«„][^“”"«»„]{1,80}[“”"»](?:\s*[-–—]\s*\S.*)?$/u

/** The number a movement title starts with, and the name after it. */
export interface MovementNumber {
  /** "#11" for "11. O Holy Night", "rIV" for "IV Another Kind of Harmony". */
  number: string
  /** What follows the number: "O Holy Night". */
  name: string
}

/**
 * The number of a numbered movement title (the first two shapes above), or
 * undefined. A title in quotes has no number. Two pages of a song book that
 * print different numbers hold different songs (core's `page-identity.ts`).
 */
export function movementNumber(title: string): MovementNumber | undefined {
  const line = title.trim()
  const numbered = NUMBERED.exec(line)
  if (numbered) {
    const name = numbered[2].trim()
    if (MONTH_AFTER_DAY.test(name.split(/\s+/)[0])) return undefined
    return { number: `#${Number(numbered[1])}`, name }
  }
  const roman = ROMAN.exec(line)
  if (!roman || !ROMAN_NUMERAL.test(roman[1])) return undefined
  if (roman[1].length < 2 && roman[2] === undefined) return undefined
  return { number: `r${roman[1]}`, name: roman[3].trim() }
}

/** Whether a page title has the shape of a movement title (see above). */
export function isMovementTitle(title: string): boolean {
  return movementNumber(title) !== undefined || QUOTED.test(title.trim())
}
