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

const NUMBERED = /^\d{1,2}\.\s*(\p{L}.*)$/u
/** A numeral, then a dot, colon or dash, or just a space, then a word. */
const ROMAN = /^([IVX]{1,5})(?:\s*([.:\-–—])\s*|\s+)\p{Lu}[\p{L}'’]/u
const ROMAN_NUMERAL = /^X{0,2}(?:IX|IV|V?I{0,3})$/
const QUOTED = /^[“”"«„][^“”"«»„]{1,80}[“”"»](?:\s*[-–—]\s*\S.*)?$/u

/** Whether a page title has the shape of a movement title (see above). */
export function isMovementTitle(title: string): boolean {
  const line = title.trim()
  const numbered = NUMBERED.exec(line)
  if (numbered) return !MONTH_AFTER_DAY.test(numbered[1].trim().split(/\s+/)[0])
  if (QUOTED.test(line)) return true
  const roman = ROMAN.exec(line)
  if (!roman || !ROMAN_NUMERAL.test(roman[1])) return false
  return roman[1].length >= 2 || roman[2] !== undefined
}
