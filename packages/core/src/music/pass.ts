/**
 * The music pass, as rules: which pages to read, and what a score means.
 *
 * A page a batch left unsorted is compared with the note sets the batch's
 * pages went to. Reading music costs machine time, so staff width picks the
 * candidates first, and only a few pages of each candidate set are read.
 * See docs/spec, *Batch ingestion* → *Matching by music*.
 *
 * Pure: no I/O, deterministic. The levels were picked on the study's six
 * batches (2026-12-10) with staff widths from our own detector, and are
 * constants so `pnpm ops music-report` can tune them.
 */
import { sameNumbers, titlesMatch, usableTitle } from "../pipeline/group-pages.js"
import { musicMatch, type MusicFeatures, type MusicPile } from "./match.js"

/** A clear match places the page: at least this score, and this far ahead
 *  of the next set. The highest score a wrong set got in the study was 15. */
export const MUSIC_PLACE = { score: 30, lead: 10 } as const
/** An unclear match is a suggestion from this score. */
export const MUSIC_SUGGEST = 8
/** A next set this close to the best is named too, and a person picks. */
export const MUSIC_CLOSE = 5
/** Pages of one print have the same staff width: within 1%, as a ratio. */
export const STAFF_WIDTH_TOLERANCE = 0.01
/** Reference pages read for each candidate set. With every page, more
 *  pages are read and wrong sets score higher. */
export const REFERENCE_PAGES = 3

export interface MusicPage {
  id: string
  /** Median staff length as a share of the page width (extract), or null. */
  staffWidth: number | null
  /** The page number printed on the page, when one was read. */
  printedPage?: number | null
}

export interface MusicCandidateSet {
  id: string
  /** The set's pages from this batch that say by themselves that they
   *  belong to it (`namedPages`). */
  namedPages: MusicPage[]
}

export interface MusicPlanEntry {
  pageId: string
  candidates: Array<{ setId: string; referenceIds: string[] }>
}

/** What a page says about itself, as grouping reads it. */
export interface NamedPageEvidence {
  id: string
  title: string
  fingerprints: string[]
  runningTitles?: string[]
}

const isPrintId = (fp: string) => fp.startsWith("cat:") || fp.startsWith("order:")

/**
 * The pages of a set that say by themselves that they belong to it: the
 * page's own title or running title is the set's, or its footer carries a
 * catalog or order number that such a page carries. A page that is in the
 * set by scan order alone is no reference: it may be a stray, and then its
 * music would pull more strays in.
 */
export function namedPages(pages: NamedPageEvidence[], setTitles: Array<string | null>): string[] {
  const titles = setTitles.flatMap((t) => {
    const usable = t === null ? null : usableTitle(t)
    return usable === null ? [] : [usable]
  })
  const says = (printed: string, strict: boolean) => {
    const own = usableTitle(printed)
    return own !== null && titles.some((t) => titlesMatch(t, own) && (!strict || sameNumbers(t, own)))
  }
  const byTitle = pages.filter((p) => says(p.title, false) || (p.runningTitles ?? []).some((r) => says(r, true)))
  const prints = new Set(byTitle.flatMap((p) => p.fingerprints.filter(isPrintId)))
  return pages.filter((p) => byTitle.includes(p) || p.fingerprints.some((fp) => prints.has(fp))).map((p) => p.id)
}

/** How far apart two staff widths are, as the log of their ratio. */
const widthDistance = (a: number, b: number) => Math.abs(Math.log(a / b))

/**
 * For each unsorted page: the sets worth reading music for, and the pages
 * of each to read. A set is a candidate when one of its named pages has the
 * page's staff width. Its reference pages are the ones with the same
 * printed page number first, then the nearest staff width. A page with no
 * staff width, or with no candidate, is left out.
 */
export function planMusicPass(pages: MusicPage[], sets: MusicCandidateSet[]): MusicPlanEntry[] {
  const plan: MusicPlanEntry[] = []
  for (const page of pages) {
    const width = page.staffWidth
    if (width === null || !(width > 0)) continue
    const candidates: MusicPlanEntry["candidates"] = []
    for (const set of sets) {
      const references = set.namedPages.flatMap((ref) => {
        if (ref.id === page.id || ref.staffWidth === null || !(ref.staffWidth > 0)) return []
        const samePage = page.printedPage != null && ref.printedPage === page.printedPage
        return [{ id: ref.id, rank: samePage ? 0 : 1, distance: widthDistance(width, ref.staffWidth) }]
      })
      if (references.length === 0) continue
      if (Math.min(...references.map((r) => r.distance)) > STAFF_WIDTH_TOLERANCE) continue
      references.sort((a, b) => a.rank - b.rank || a.distance - b.distance || a.id.localeCompare(b.id))
      candidates.push({ setId: set.id, referenceIds: references.slice(0, REFERENCE_PAGES).map((r) => r.id) })
    }
    if (candidates.length > 0) plan.push({ pageId: page.id, candidates })
  }
  return plan
}

/** Every page the plan wants read, each once: the unsorted pages and their references. */
export function pagesToRead(plan: MusicPlanEntry[]): string[] {
  return [...new Set(plan.flatMap((entry) => [entry.pageId, ...entry.candidates.flatMap((c) => c.referenceIds)]))]
}

export interface MusicVerdict {
  /** The set the page's music matched best, and its score. */
  setId: string
  score: number
  /** The next best set, when there is one. */
  nextSetId: string | null
  nextScore: number | null
  /** Clear enough to place the page (`MUSIC_PLACE`). Otherwise a suggestion. */
  clear: boolean
}

/**
 * What the scores of one page say. Null when no set scores `MUSIC_SUGGEST`:
 * then the music says nothing and nothing is stored.
 */
export function judgeMusic(scores: Array<{ setId: string; score: number }>): MusicVerdict | null {
  const ranked = [...scores].sort((a, b) => b.score - a.score || a.setId.localeCompare(b.setId))
  const best = ranked[0]
  if (best === undefined || best.score < MUSIC_SUGGEST) return null
  const next = ranked[1]
  return {
    setId: best.setId,
    score: best.score,
    nextSetId: next?.setId ?? null,
    nextScore: next?.score ?? null,
    clear: best.score >= MUSIC_PLACE.score && (next === undefined || best.score - next.score >= MUSIC_PLACE.lead),
  }
}

/** The sets a stored match is a suggestion for: the best, and the next one when it is close. */
export function suggestedSets(match: { setId: string; score: number; nextSetId: string | null; nextScore: number | null }): string[] {
  const close = match.nextSetId !== null && match.nextScore !== null && match.score - match.nextScore <= MUSIC_CLOSE
  return close && match.nextSetId !== null ? [match.setId, match.nextSetId] : [match.setId]
}

/**
 * The score of one page against each of its candidate sets, from the bar
 * facts that could be read. A set none of whose reference pages were read
 * gets no score; a page that was not read gets none at all.
 */
export function scoreMusicPlan(
  entry: MusicPlanEntry,
  features: ReadonlyMap<string, MusicFeatures>,
  pile: MusicPile,
): Array<{ setId: string; score: number }> {
  const page = features.get(entry.pageId)
  if (page === undefined) return []
  return entry.candidates.flatMap((candidate) => {
    const references = candidate.referenceIds.flatMap((id) => features.get(id) ?? [])
    const score = musicMatch(page, references, pile)
    return score === null ? [] : [{ setId: candidate.setId, score }]
  })
}
