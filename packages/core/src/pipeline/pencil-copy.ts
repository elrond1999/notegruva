/**
 * Which copy of a page is clean (docs/spec.md, *Dedupe*: **Copies with pencil
 * marks lose canonical**). Players write on their parts in pencil, and a band
 * often scans a clean copy of a part and a written-on copy of it. The pencil
 * is measured per page when it is stored (`files.pencil_marks`,
 * `measurePencil` in @notegruva/image).
 *
 * Pure: both dedupe steps call it after the clipped-copy rank.
 */
import { replaceInUse, type DuplicateLink, type PreferWholeResult } from "./clipped-copy.js"

/** Pencil stroke pixels (at the analysis width) a copy must carry less, head
 *  to head, before it replaces the copy in use. A clean page measures 0 to
 *  about 50; copies on the first set measured (2026-12-17) that a member had
 *  written on measured 450 to 12,500. A page between, at 285, stays as it is. */
export const PENCIL_MARGIN = 300

export interface PreferCleanOptions {
  /** A copy's pencil stroke pixels, or undefined when it was not measured. */
  pencilOf: (id: string) => number | undefined
  /** Whether `candidate` ranks the same as `inUse` on every key that comes
   *  before this one (approval, scanner cut, clipped text, ...): only such a
   *  copy may take its place. */
  sameRank: (inUse: string, candidate: string) => boolean
  /** A copy in use that must stay (a page a person marked, settled by time). */
  keep?: (inUse: string) => boolean
}

/**
 * Put the cleanest copy of each page in use. A copy replaces the one in use
 * when it ranks the same before this key and carries at least
 * `PENCIL_MARGIN` stroke pixels less; the cleanest wins, the earliest link on
 * a tie. A copy that was not measured takes no part.
 */
export function preferCleanCopies<P extends DuplicateLink>(
  duplicates: readonly P[],
  options: PreferCleanOptions,
): PreferWholeResult<P> {
  return replaceInUse(duplicates, (inUse, copies) => {
    if (options.keep?.(inUse)) return undefined
    const inUsePencil = options.pencilOf(inUse)
    if (inUsePencil === undefined) return undefined
    let best: { id: string; pencil: number } | undefined
    for (const candidate of copies) {
      const pencil = options.pencilOf(candidate)
      if (pencil === undefined || inUsePencil - pencil < PENCIL_MARGIN) continue
      if (!options.sameRank(inUse, candidate)) continue
      if (best === undefined || pencil < best.pencil) best = { id: candidate, pencil }
    }
    return best?.id
  })
}
