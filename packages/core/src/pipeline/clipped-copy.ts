/**
 * Which copy of a page is clipped (docs/spec.md, *Dedupe*: **Clipped copies
 * lose canonical**). A photocopy cut before scanning lies inside the
 * scanner's frame, so the scan check (`files.scan_cut`) does not see it. Its
 * OCR lines do: they lack letters at the start or end that another copy of
 * the same page has ("hlights from Grease" against "Highlights from Grease").
 *
 * Pure: both dedupe steps call it after they have grouped the copies.
 */

/** Letters more a copy must show, head to head, before it replaces the copy
 *  the sort put first. Two scans of one uncut sheet differ by 0 to 3; the
 *  real cuts found in production (2026-12-14) show 4 to 6. */
export const CLIPPED_MARGIN = 4

/** Shorter lines ("mf", "A", "4 2") say nothing. */
const MIN_LINE = 8
/** A longer line that starts or ends the same way but is more than this much
 *  longer is another line, not the same one cut. */
const MAX_LOST = 12

export interface CopyText {
  id: string
  /** The copy's header and footer lines (`edgeLines`). */
  lines: readonly string[]
}

/** Where the title, the part name, the credits and the footer stand. OCR of
 *  the music between them (notes read as "aaaa", dynamics) differs on every
 *  scan and says nothing about a cut. */
const HEADER_SHARE = 0.25
const FOOTER_SHARE = 0.88

/**
 * The lines a cut shows on: those in the top quarter and the bottom eighth of
 * the page, by their centre. Without the page's height, every line.
 */
export function edgeLines(
  lines: ReadonlyArray<{ text: string; centerY?: number }>,
  pageHeight: number | undefined,
): string[] {
  if (!pageHeight || pageHeight <= 0) return lines.map((l) => l.text)
  return lines
    .filter((l) => l.centerY === undefined || l.centerY <= pageHeight * HEADER_SHARE || l.centerY >= pageHeight * FOOTER_SHARE)
    .map((l) => l.text)
}

/** Lower case, letters, digits and single spaces only. */
const norm = (line: string): string =>
  line
    .toLowerCase()
    .replace(/[^a-z0-9æøå ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()

const LETTER = /[a-zæøå]/

/**
 * Letters `line` lacks against `other` when `other` is the same line with more
 * at the start or the end. Only a cut inside a word counts (letters on both
 * sides of where `line` stops): OCR that drops or adds a whole word ("5 in
 * tempo" against "in tempo") is noise, not a cut. Digits never count.
 */
function lostLetters(line: string, other: string): number {
  const extra = other.length - line.length
  if (extra <= 0 || extra > MAX_LOST) return 0
  let lost: string
  if (other.endsWith(line)) {
    lost = other.slice(0, extra)
    if (!LETTER.test(lost.at(-1)!) || !LETTER.test(line[0])) return 0
  } else if (other.startsWith(line)) {
    lost = other.slice(line.length)
    if (!LETTER.test(line.at(-1)!) || !LETTER.test(lost[0])) return 0
  } else return 0
  return [...lost].filter((c) => LETTER.test(c)).length
}

function linesToCompare(copy: CopyText): string[] {
  return copy.lines.map(norm).filter((l) => l.length >= MIN_LINE)
}

/** Letters `a` lacks at the ends of its lines against `b`'s lines. */
function lostAgainst(a: readonly string[], b: readonly string[]): number {
  let total = 0
  for (const line of a) {
    let best = 0
    for (const other of b) best = Math.max(best, lostLetters(line, other))
    total += best
  }
  return total
}

/**
 * Each copy's score against the others: the letters it lacks against them,
 * minus what they lack against it. Positive is clipped; the lowest score is
 * the most complete copy.
 */
export function clippedLetters(copies: readonly CopyText[]): Map<string, number> {
  const lines = new Map(copies.map((c) => [c.id, linesToCompare(c)]))
  const scores = new Map<string, number>()
  for (const c of copies) {
    let score = 0
    for (const o of copies) {
      if (o === c) continue
      score += lostAgainst(lines.get(c.id)!, lines.get(o.id)!) - lostAgainst(lines.get(o.id)!, lines.get(c.id)!)
    }
    scores.set(c.id, score)
  }
  return scores
}

/**
 * Letters `inUse` lacks against `candidate`, minus what `candidate` lacks
 * against it: how much more of the page the candidate shows. Head to head,
 * so a third copy of the page cannot tip it.
 */
export function lettersGained(inUse: CopyText, candidate: CopyText): number {
  const a = linesToCompare(inUse)
  const b = linesToCompare(candidate)
  return lostAgainst(a, b) - lostAgainst(b, a)
}

export interface DuplicateLink {
  fileId: string
  duplicateOfId: string
}

export interface PreferWholeOptions {
  /** A copy's header and footer lines (`edgeLines`), or undefined. */
  textOf: (id: string) => Omit<CopyText, "id"> | undefined
  /** Whether `candidate` ranks the same as `inUse` on every key that comes
   *  before this one (approval, scanner cut, ...): only such a copy may
   *  take its place. */
  sameRank: (inUse: string, candidate: string) => boolean
  /** A copy in use that must stay (a page a person marked, settled by time). */
  keep?: (inUse: string) => boolean
}

export interface PreferWholeResult<P extends DuplicateLink> {
  duplicates: P[]
  /** The copy now in use, mapped to the clipped one it replaced. */
  replaced: Map<string, string>
}

/**
 * Replace the copy in use of each page where `pick` names a better one.
 * `duplicates` are links of a copy to the copy in use (followed to the root,
 * so a chain counts as one page); `pick` gets the copy in use and its other
 * copies, in link order, and returns the copy to use instead, or undefined.
 * The links are rewritten so every copy points at the new one, the replaced
 * copy included. Shared by the ranks that run after the dedupe steps have
 * grouped the copies (clipped text here, pencil in pencil-copy.ts).
 */
export function replaceInUse<P extends DuplicateLink>(
  duplicates: readonly P[],
  pick: (inUse: string, copies: readonly string[]) => string | undefined,
): PreferWholeResult<P> {
  const parent = new Map(duplicates.map((d) => [d.fileId, d.duplicateOfId]))
  const rootOf = (id: string): string => {
    const seen = new Set<string>()
    let at = id
    while (parent.has(at) && !seen.has(at)) {
      seen.add(at)
      at = parent.get(at)!
    }
    return at
  }
  const groups = new Map<string, string[]>()
  for (const d of duplicates) {
    const root = rootOf(d.fileId)
    groups.set(root, [...(groups.get(root) ?? []), d.fileId])
  }

  const winnerOf = new Map<string, string>()
  for (const [inUse, copies] of groups) {
    const winner = pick(inUse, copies)
    if (winner !== undefined && winner !== inUse) winnerOf.set(inUse, winner)
  }
  if (winnerOf.size === 0) return { duplicates: [...duplicates], replaced: new Map() }

  const out: P[] = []
  for (const d of duplicates) {
    const root = rootOf(d.fileId)
    const winner = winnerOf.get(root)
    if (winner === undefined) out.push(d)
    else if (d.fileId === winner) out.push({ ...d, fileId: root, duplicateOfId: winner })
    else out.push({ ...d, duplicateOfId: winner })
  }
  return { duplicates: out, replaced: new Map([...winnerOf].map(([old, now]) => [now, old])) }
}

/**
 * Put the least clipped copy of each page in use (`replaceInUse`). A copy
 * replaces the one in use when it ranks the same before this key and shows
 * at least `CLIPPED_MARGIN` letters more of the page head to head
 * (`lettersGained`); the largest gain wins, the earliest link on a tie.
 */
export function preferWholeCopies<P extends DuplicateLink>(
  duplicates: readonly P[],
  options: PreferWholeOptions,
): PreferWholeResult<P> {
  return replaceInUse(duplicates, (inUse, copies) => {
    if (options.keep?.(inUse)) return undefined
    const texts: CopyText[] = []
    for (const id of [inUse, ...copies]) {
      const text = options.textOf(id)
      if (text && text.lines.length > 0) texts.push({ id, ...text })
    }
    if (texts.length < 2 || texts[0].id !== inUse) return undefined
    let best: { id: string; gain: number } | undefined
    for (const candidate of texts.slice(1)) {
      if (!options.sameRank(inUse, candidate.id)) continue
      const gain = lettersGained(texts[0], candidate)
      if (gain >= CLIPPED_MARGIN && (best === undefined || gain > best.gain)) best = { id: candidate.id, gain }
    }
    return best?.id
  })
}
