/**
 * The part of a sheet's back, read from its front (docs/spec, *Analyze* → *The
 * back of a sheet*). Many editions print the title and the part name on a part's
 * first page only, so page 2 reads no part. In a two-sided scan the two are one
 * sheet: pages (1,2), (3,4) ... of the source file.
 *
 * That holds for a whole file or not at all. Over all stored scans (2026-12-10)
 * two named sides of a sheet name the same part 445 times and different parts 495
 * times: many files hold two parts on one sheet, or start one page off. So one
 * sheet that breaks the pattern stops the rule for its file. A page with no voice
 * shows as a warning; a page on the wrong voice does not.
 */
import { normalizeTitle, titlesMatch, usableTitle } from "./group-pages.js"

/** Fewer sheets than this say nothing about how the file was scanned. */
const MIN_SHEETS = 3

export interface SheetPart {
  name: string
  voice: number
}

export interface SheetSide<P extends SheetPart> {
  fileId: string
  /** The source file and the page's 1-based number in it. */
  sourceId: string
  pageNumber: number
  /** Every line OCR read on the page. */
  lines: readonly string[]
  /** The page's own part, null when it names none. */
  part: P | null
  /** A person chose the part: it says nothing about how the file was scanned. */
  placed: boolean
  /** A cover, an instrument list, a score page: no side of a part. */
  notAPart: boolean
}

/** Does the page print the set's title? */
function printsTitle(lines: readonly string[], title: string): boolean {
  return lines.some((line) => titlesMatch(normalizeTitle(line), title))
}

/**
 * The part of every page that names none but is the back of a sheet whose front
 * does, by file id. Empty for a file that does not follow the pattern: one side
 * of every sheet, and only one, prints the title, and no back names another part
 * than its front.
 */
export function sheetBackParts<P extends SheetPart>(
  sides: readonly SheetSide<P>[],
  setTitle: string,
): Map<string, P> {
  const found = new Map<string, P>()
  const title = usableTitle(setTitle)
  if (!title) return found

  const bySource = new Map<string, SheetSide<P>[]>()
  for (const side of sides) bySource.set(side.sourceId, [...(bySource.get(side.sourceId) ?? []), side])

  for (const file of bySource.values()) {
    const byNumber = new Map(file.map((s) => [s.pageNumber, s]))
    const sheets = file.flatMap((a) => {
      const b = a.pageNumber % 2 === 1 ? byNumber.get(a.pageNumber + 1) : undefined
      return b && !a.notAPart && !b.notAPart ? [[a, b] as const] : []
    })
    if (sheets.length < MIN_SHEETS) continue

    const backs = new Map<string, P>()
    const follows = sheets.every(([a, b]) => {
      const aTitled = printsTitle(a.lines, title)
      if (aTitled === printsTitle(b.lines, title)) return false
      const [front, back] = aTitled ? [a, b] : [b, a]
      if (!front.part) return true
      if (!back.part) backs.set(back.fileId, front.part)
      else if (front.placed || back.placed) return true
      else if (back.part.name !== front.part.name || back.part.voice !== front.part.voice) return false
      return true
    })
    if (follows) for (const [fileId, part] of backs) found.set(fileId, part)
  }
  return found
}
