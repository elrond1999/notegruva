/**
 * Footer fingerprints: the publisher's identifiers printed at the bottom
 * of every page of a piece. A catalog number ("BDM00030") is printed on
 * every part of one piece and on no other piece, so it ties pages together
 * that carry no readable title (on 2026-10-29, 60% of the pages uploaded
 * had none). A copyright line ("© 2000 Belwin-Mills") is weaker: one
 * publisher prints many pieces in a year.
 *
 * Pure: takes OCR lines with their vertical position.
 */

export interface PositionedLine {
  text: string
  /** Vertical center of the line, in page pixels. */
  centerY: number
}

/** Lines whose center sits below this fraction of the page height are the
 *  footer. Real footers sat at 0.97 to 1.00 (2026-10-29); numbers higher up
 *  are bar numbers and notation ("992000" at 0.24 on an overview). */
export const FOOTER_BAND = 0.88

/** OCR reads these letters for digits inside a number. */
const DIGIT_MISREADS: Record<string, string> = { O: "0", o: "0", I: "1", l: "1" }

function digits(raw: string): string {
  return raw.replace(/[OoIl]/g, (c) => DIGIT_MISREADS[c] ?? c)
}

/** US state abbreviations. Followed by five digits they are the ZIP code
 *  of the publisher's address, not a catalog number. */
const US_STATES = new Set(
  (
    "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND " +
    "OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC"
  ).split(" "),
)
const ZIP_LENGTH = 5
const SWISS_POSTCODE_LENGTH = 4

/**
 * Letters and digits that are part of the publisher's address. They look
 * like a catalog number but are printed on every piece the publisher sells:
 * "P.O. BOX 13819 MILWAUKEE, WI 53213" (Hal Leonard), "OSKALOOSA, IA 52577"
 * (Barnhouse), "CH-3963 Crans-Montana" (Marc Reift). On 2026-11-16 a stray
 * page of one Hal Leonard piece joined the set of another by "WI53213".
 */
function isAddress(prefix: string, number: string): boolean {
  if (prefix === "BOX") return true
  if (US_STATES.has(prefix) && number.length === ZIP_LENGTH) return true
  return prefix === "CH" && number.length === SWISS_POSTCODE_LENGTH
}

/**
 * A catalog number printed as three groups of digits, "012-3564-00": C. L.
 * Barnhouse prints it under the title of every part (14 to 16% down the
 * page) and on the cover's price line ("Catalog No. 012-3564-00", 35%
 * down), never in the footer. The shape is the publisher's own, so it is
 * read wherever it sits: on 2026-11-17 it was the only thing tying the
 * *Goddess of Fire* cover, whose title is art OCR could not read, to its
 * parts. Exactly 3-4-2 digits: a Dutch footer's "03-1132-07" came out of
 * OCR as seven different numbers on one piece, and a phone number (3-3-4)
 * or an ISMN (979-0-...) is another kind of number.
 */
const DASHED_CATALOG = /(?<![\w-])([0-9][0-9OIl]{2})[-–]([0-9OIl]{4})[-–]([0-9OIl]{2})(?![\w-])/g

/**
 * `DASHED_CATALOG` as a plain pattern, with no groups and no lookarounds,
 * so a database query can load only the lines that may hold one (the
 * catalog numbers of the org's sets, apps/web lib/staging-suggestions.ts).
 * It matches more than `DASHED_CATALOG`; `footerFingerprints` decides.
 */
export const DASHED_CATALOG_SHAPE = "[0-9][0-9OIl]{2}[-–][0-9OIl]{4}[-–][0-9OIl]{2}"

/** The same for a catalog number of letters and digits ("BDM00030"). */
export const LETTER_CATALOG_SHAPE = "[A-Z]{2,5}[ -]?[0-9][0-9OIl]{3,}"

function dashedCatalogNumbers(text: string): string[] {
  return [...text.matchAll(DASHED_CATALOG)].flatMap((m) => {
    const groups = [m[1], m[2], m[3]].map(digits)
    return groups.every((g) => /^\d+$/.test(g)) ? [`cat:${groups.join("-")}`] : []
  })
}

/**
 * The fingerprints of a piece's print on a page, deduplicated:
 *
 * - `cat:<PREFIX><DIGITS>`: a catalog number in the footer, letters then at
 *   least four digits ("BDM00030", "CB-1234" as `cat:CB1234`), unless they
 *   are part of an address (`isAddress`);
 * - `cat:<NNN-NNNN-NN>`: a catalog number in the dashed shape
 *   (`DASHED_CATALOG`), anywhere on the page;
 * - `c:<year> <publisher>`: a copyright line in the footer, the publisher
 *   folded to its first ten letters.
 *
 * Bare numbers are left out: in a footer they are a store's order number
 * ("Order 5779807 | copies purchased by ..."), and one order can hold
 * several pieces. Returns nothing when the page height is unknown, since a
 * footer can then not be told from a bar number.
 */
export function footerFingerprints(lines: PositionedLine[], pageHeight: number): string[] {
  if (!(pageHeight > 0)) return []
  const out = new Set<string>()
  for (const line of lines) {
    for (const fp of dashedCatalogNumbers(line.text)) out.add(fp)
    if (line.centerY / pageHeight < FOOTER_BAND) continue
    const text = line.text
    for (const m of text.matchAll(/\b([A-Z]{2,5})[ -]?([0-9][0-9OIl]{3,})\b/g)) {
      const n = digits(m[2])
      if (/^\d+$/.test(n) && !isAddress(m[1], n)) out.add(`cat:${m[1]}${n}`)
    }
    const c = text.match(/(?:©|\(c\)|copyright)\s*((?:19|20)\d{2})\s*(?:by\s+)?([A-Za-z][A-Za-z .&-]{3,40})/i)
    if (c) {
      const publisher = c[2].toLowerCase().replace(/[^a-z]/g, "").slice(0, 10)
      if (publisher.length >= 4) out.add(`c:${c[1]} ${publisher}`)
    }
  }
  return [...out]
}

/** Words of the music itself. A line that ends in one of them before the
 *  dash is a marking in the last staff ("cresc. - 3", "poco a poco - 2"), not
 *  a running footer: the footer band also holds the last staff on a tightly
 *  cropped page. */
export const MARKING_WORDS = new Set([
  "cresc", "crescendo", "decresc", "decrescendo", "dim", "diminuendo", "rit", "ritard", "ritardando",
  "rall", "rallentando", "accel", "accelerando", "poco", "molto", "piu", "meno", "sim", "simile",
  "solo", "soli", "tutti", "div", "divisi", "unis", "unison", "coda", "fine", "segno", "tacet",
  "cue", "play", "bar", "bars", "measure", "measures", "takt", "ten", "tenuto", "stacc", "staccato",
  "legato", "marc", "marcato", "espr", "dolce", "tempo", "opt", "mute", "open", "end", "time", "times",
])

/** "Themes from Jurassic Park - 2", "Jupiter - 2": text whose last word has
 *  three letters or more, then a dash and a one-digit number. The letter
 *  before the dash keeps an ISMN ("ISMN 979-0-2617-0359-8") and bar numbers
 *  out. */
const RUNNING_FOOTER = /^.*?(\p{L}{3,})[.!?')\]]*\s*[-–—]\s*(\d)$/u

/** The highest page number a running footer may give: the same limit as a
 *  label's marker ("Baritone - 2", `extractPageIndex`). */
const MAX_FOOTER_PAGE = 9

/**
 * The page number a running footer prints: "<title> - <N>" at the bottom of
 * the page, as Hal Leonard parts do ("Themes from Jurassic Park - 2" on the
 * second page of every part, "Theme From Spider-Man - 1" on the first). It is
 * the page within the part, the same number a label like "Baritone - 2"
 * gives. The first page often prints its copyright lines there instead and
 * no number. A one-word title counts ("Jupiter - 2"); a word of the music
 * before the dash does not ("cresc. - 3").
 *
 * Returns undefined when no footer line has that shape, when two lines give
 * different numbers, or when the page height is unknown. The footer band is
 * wide (real running footers sat at 0.88 to 1.00 of the page height on
 * 2026-11-11), so the shape of the line carries the proof, not its place.
 */
export function footerPageNumber(lines: PositionedLine[], pageHeight: number): number | undefined {
  if (!(pageHeight > 0)) return undefined
  let found: number | undefined
  for (const line of lines) {
    if (line.centerY / pageHeight < FOOTER_BAND) continue
    const m = RUNNING_FOOTER.exec(line.text.trim())
    if (!m) continue
    if (MARKING_WORDS.has(m[1].toLowerCase())) continue
    const n = Number(m[2])
    if (n < 1 || n > MAX_FOOTER_PAGE) continue
    if (found !== undefined && found !== n) return undefined
    found = n
  }
  return found
}

/** A page number standing alone in the margin sits this close to the top or
 *  bottom edge. The last staff ends higher: a triplet "3" read at 0.895 of
 *  the page height (seen 2026-11-12) must not count. */
const MARGIN_TOP = 0.05
const MARGIN_BOTTOM = 0.95

/** "2", "- 2 -", "-2-": a lone digit, with a dash on both sides or on none
 *  (a dash on one side only is how OCR reads a triplet or a tie). */
const BARE_PAGE_NUMBER = /^(?:(\d)|[-–—]\s*(\d)\s*[-–—])$/

/**
 * A page number printed alone in the top or bottom margin ("2", "- 2 -").
 * The weakest printed page number: it is used for the order of a part's
 * pages only when neither the label nor a running footer gives one, and
 * never to tell two scans apart. No production page printed one on
 * 2026-11-12, so the rule is untested on real scans.
 */
export function marginPageNumber(lines: PositionedLine[], pageHeight: number): number | undefined {
  if (!(pageHeight > 0)) return undefined
  let found: number | undefined
  for (const line of lines) {
    const at = line.centerY / pageHeight
    if (at > MARGIN_TOP && at < MARGIN_BOTTOM) continue
    const m = BARE_PAGE_NUMBER.exec(line.text.trim())
    if (!m) continue
    const n = Number(m[1] ?? m[2])
    if (n < 1 || n > MAX_FOOTER_PAGE) continue
    if (found !== undefined && found !== n) return undefined
    found = n
  }
  return found
}

/**
 * A copyright line in the footer ("Copyright © 1993 ...", "All Rights
 * Reserved"). Publishers print it on the first page of a part; some print it
 * on every page, and then it tells the pages of that part nothing.
 *
 * Measured on 2026-11-12 on the 86 pairs of shown pages of one part whose
 * order is known from a printed page number: as a first-page sign, together
 * with the credits, it put 71 pairs in the right order and 0 in the wrong one.
 */
export function hasCopyrightFooter(lines: PositionedLine[], pageHeight: number): boolean {
  if (!(pageHeight > 0)) return false
  return lines.some(
    (line) => line.centerY / pageHeight >= FOOTER_BAND && /copyright|©|all rights reserved/i.test(line.text),
  )
}

/** The music sits between the header and the footer band. */
const MUSIC_TOP = 0.12

/** Bar numbers a part can reach. Below 10 a number is mostly a rest count
 *  ("8" bars rest), a fingering or a time signature. */
const MIN_BAR = 10
const MAX_BAR = 400

/** A number of one to three digits that stands alone: not part of a word, a
 *  longer number, a decimal or a tempo mark. A tempo mark is a note sign, "="
 *  and a number ("♩ = 92"): OCR loses the note sign and often reads a space
 *  after the "=", so a number after "=" never counts, with or without one
 *  to three spaces ("=120", "= 92", "Andante = 84"). */
const LONE_NUMBER = /(?<![\p{L}\d=.,]|=\s{1,3})\d{1,3}(?![\p{L}\d.,])/gu

/**
 * Where in the piece a page is, from the bar numbers printed in the music:
 * the middle one (median) of the numbers from 10 to 400 that OCR read
 * between the header and the footer. Page 2 of a part holds higher bar
 * numbers than page 1, so the value orders the pages of one part. It is not
 * a bar number to show anyone: OCR reads rest counts too, and the median
 * only has to rise from page to page. Tempo marks are left out: in a song
 * book ("18 Christmas Songs") they were the only numbers in the music, and
 * the pages were sorted by how fast each song goes.
 *
 * Measured on 2026-11-12 on the 93 pairs of pages of one part whose order is
 * known from a printed page number: 84 in the right order, 0 wrong, 9 with no
 * answer (one page had no number).
 */
export function barNumberHint(lines: PositionedLine[], pageHeight: number): number | undefined {
  if (!(pageHeight > 0)) return undefined
  const bars: number[] = []
  for (const line of lines) {
    const at = line.centerY / pageHeight
    if (at <= MUSIC_TOP || at >= FOOTER_BAND) continue
    for (const m of line.text.matchAll(LONE_NUMBER)) {
      const n = Number(m[0])
      if (n >= MIN_BAR && n <= MAX_BAR) bars.push(n)
    }
  }
  if (bars.length === 0) return undefined
  bars.sort((a, b) => a - b)
  const mid = bars.length >> 1
  return bars.length % 2 === 1 ? bars[mid] : (bars[mid - 1] + bars[mid]) / 2
}
