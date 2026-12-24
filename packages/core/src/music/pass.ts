/**
 * The music pass, as rules: which pages to read, and what a score means.
 *
 * A page a batch left unsorted, or put in a set by scan order alone, is
 * compared with the note sets of the org: the sets the batch's pages went to
 * ("batch" sets) and every other set ("other" sets). Reading music costs
 * machine time, so staff width picks the batch sets first, and only a few
 * pages of each candidate set are read. See docs/spec, *Batch ingestion* →
 * *Matching by music*.
 *
 * Pure: no I/O, deterministic. The levels were picked on 2026-12-11 by a
 * replay over the whole pilot library (`docs/changes`, music-sorts-more),
 * and are constants so `pnpm ops music-report` can tune them.
 */
import { arrangersConflict, sameNumbers, titlesMatch, usableTitle } from "../pipeline/group-pages.js"
import { barScore, musicMatch, type MusicFeatures, type MusicPile } from "./match.js"

/** A clear match places the page: at least this score, and this far ahead
 *  of the next set (for a page in a set by scan order: of its own set). In
 *  the replay a page whose song had no set reached at most 20 against a
 *  batch set. */
export const MUSIC_PLACE = { score: 25, lead: 15 } as const
/** An unclear match is a suggestion from this score: a batch set... */
export const MUSIC_SUGGEST = 15
/** ...and another set, which has no staff width to narrow it down. */
export const MUSIC_SUGGEST_OTHER = 20
/** Two sets share music when a reference page of one scores this against a
 *  reference page of the other (two carol books with the same carol). Music
 *  alone never chooses between them. */
export const MUSIC_SHARED = 25
/** A next set this close to the best is named too, and a person picks. */
export const MUSIC_CLOSE = 5
/** Pages of one print have the same staff width: within 1%, as a ratio. */
export const STAFF_WIDTH_TOLERANCE = 0.01
/** Reference pages read for each candidate set. With every page, more
 *  pages are read and wrong sets score higher. */
export const REFERENCE_PAGES = 3
/** Read reference pages a page is scored against, for another set. Six gave
 *  the same placements in the replay as every named page, at a quarter of
 *  the work. */
export const OTHER_REFERENCE_PAGES = 6

export interface MusicPage {
  id: string
  /** Median staff length as a share of the page width (extract), or null. */
  staffWidth: number | null
  /** The page number printed on the page, when one was read. */
  printedPage?: number | null
  /** The arrangers credited on the page, when it names any. */
  arrangers?: string[]
}

/** A set that received pages of the batch, or any other set of the org. */
export type MusicSetKind = "batch" | "other"

export interface MusicCandidateSet {
  id: string
  /** The set's pages that say by themselves that they belong to it
   *  (`namedPages`): from this batch for a batch set. */
  namedPages: MusicPage[]
  /** Another set's music reference (`nextReferenceStep`): pages another
   *  voice of the set vouches for, named or not. */
  referencePages?: MusicPage[]
  /** "batch" when absent. */
  kind?: MusicSetKind
  /** The set's arrangers. A page that credits another arranger is another
   *  arrangement of the same tune, which music cannot tell apart. */
  arrangers?: string[]
}

export interface MusicCandidate {
  setId: string
  /** For a batch set, the pages to read. For another set, every named page
   *  and reference page, the same printed page number first: the read ones
   *  are scored. */
  referenceIds: string[]
  kind?: MusicSetKind
  /** Another set: how many of `referenceIds` print the page's number. */
  samePage?: number
}

export interface MusicPlanEntry {
  pageId: string
  /** The set the page is in by scan order. Absent for an unsorted page. */
  inSetId?: string
  candidates: MusicCandidate[]
}

/** A page to compare: unsorted, or in a batch set by scan order alone. */
export interface MusicPassPage extends MusicPage {
  inSetId?: string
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
 * For each page: the sets worth reading music for, and the pages of each to
 * read. A batch set is a candidate when one of its named pages has the
 * page's staff width; its reference pages are the ones with the same printed
 * page number first, then the nearest staff width. Staff width changes
 * between scan sessions, so every other set with a named or reference page is a
 * candidate, also for a page with no staff width. A page in a set by scan
 * order always has its own set as a candidate, staff width or not: the
 * distance to it is what a move is judged by. A set whose arranger the page
 * contradicts is no candidate (`arrangersConflict`, as grouping has it). A
 * page with no candidate is left out.
 */
export function planMusicPass(pages: MusicPassPage[], sets: MusicCandidateSet[]): MusicPlanEntry[] {
  const plan: MusicPlanEntry[] = []
  for (const page of pages) {
    const width = page.staffWidth !== null && page.staffWidth > 0 ? page.staffWidth : null
    const candidates: MusicCandidate[] = []
    for (const set of sets) {
      const own = set.id === page.inSetId
      if (!own && arrangersConflict(page.arrangers ?? [], set.arrangers ?? [])) continue
      if (set.kind === "other" && !own) {
        const known = new Map([...set.namedPages, ...(set.referencePages ?? [])].map((ref) => [ref.id, ref]))
        known.delete(page.id)
        if (known.size === 0) continue
        const same = (ref: MusicPage) => page.printedPage != null && ref.printedPage === page.printedPage
        const ordered = [...known.values()].sort((a, b) => Number(same(b)) - Number(same(a)) || a.id.localeCompare(b.id))
        candidates.push({ setId: set.id, kind: "other", referenceIds: ordered.map((r) => r.id), samePage: ordered.filter(same).length })
        continue
      }
      const references = set.namedPages.flatMap((ref) => {
        if (ref.id === page.id) return []
        const samePage = page.printedPage != null && ref.printedPage === page.printedPage
        const distance = width !== null && ref.staffWidth !== null && ref.staffWidth > 0 ? widthDistance(width, ref.staffWidth) : Infinity
        // A page with no staff width is a reference of the page's own set only.
        if (distance === Infinity && !own) return []
        return [{ id: ref.id, rank: samePage ? 0 : 1, distance }]
      })
      if (references.length === 0) continue
      if (!own && Math.min(...references.map((r) => r.distance)) > STAFF_WIDTH_TOLERANCE) continue
      references.sort((a, b) => a.rank - b.rank || a.distance - b.distance || a.id.localeCompare(b.id))
      candidates.push({ setId: set.id, referenceIds: references.slice(0, REFERENCE_PAGES).map((r) => r.id) })
    }
    const others = candidates.filter((c) => c.setId !== page.inSetId)
    if (others.length === 0) continue
    plan.push({ pageId: page.id, ...(page.inSetId !== undefined ? { inSetId: page.inSetId } : {}), candidates })
  }
  return plan
}

/** Every page the plan wants read, each once: the pages and the reference
 *  pages of their batch sets. Another set's pages are read once, by
 *  `otherSetReads`. */
export function pagesToRead(plan: MusicPlanEntry[]): string[] {
  return [
    ...new Set(plan.flatMap((entry) => [entry.pageId, ...entry.candidates.flatMap((c) => (c.kind === "other" ? [] : c.referenceIds))])),
  ]
}

/** Every page a score may use: `pagesToRead`, and another set's named and reference pages. */
export function pagesToScore(plan: MusicPlanEntry[]): string[] {
  return [...new Set(plan.flatMap((entry) => [entry.pageId, ...entry.candidates.flatMap((c) => c.referenceIds)]))]
}

/**
 * Pages of other sets to read so each has `REFERENCE_PAGES` read named pages:
 * a set's pages are read once and kept, so this is only for a set no
 * earlier pass read enough of. The lowest printed page number first (a first
 * page matches across scan sessions best), then the id.
 */
export function otherSetReads(sets: MusicCandidateSet[], read: ReadonlySet<string>): string[] {
  return sets.flatMap((set) => {
    if (set.kind !== "other") return []
    const missing = REFERENCE_PAGES - set.namedPages.filter((p) => read.has(p.id)).length
    if (missing <= 0) return []
    return set.namedPages
      .filter((p) => !read.has(p.id))
      .sort((a, b) => (a.printedPage ?? 99) - (b.printedPage ?? 99) || a.id.localeCompare(b.id))
      .slice(0, missing)
      .map((p) => p.id)
  })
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

/** What the pass knows besides the scores, to judge one page. */
export interface MusicJudgeContext {
  /** The set the page is in by scan order. Absent for an unsorted page. */
  inSetId?: string
  /** The kind of each candidate set; "batch" when absent. */
  kinds?: ReadonlyMap<string, MusicSetKind>
  /** Pairs of batch sets that share music (`sharedMusic`). */
  shared?: ReadonlySet<string>
}

/** The key of a pair of sets, the same both ways. */
export const pairKey = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`)

/**
 * What the scores of one page say. Null when the music says nothing: no set
 * scores its level for a suggestion, or the page is in a set by scan order
 * and no other set clearly beats it (such a page gets no suggestion).
 *
 * A clear match is `MUSIC_PLACE`: the score, and the lead over the next set,
 * or for a page in a set over that set. Never clear when the best set shares
 * music with another candidate batch set, or with the page's own set.
 */
export function judgeMusic(scores: Array<{ setId: string; score: number }>, context: MusicJudgeContext = {}): MusicVerdict | null {
  const { inSetId, kinds, shared } = context
  const ranked = [...scores].sort((a, b) => b.score - a.score || a.setId.localeCompare(b.setId))
  const others = ranked.filter((s) => s.setId !== inSetId)
  const best = others[0]
  if (best === undefined) return null
  const kind = kinds?.get(best.setId) ?? "batch"
  const sharesMusic =
    shared !== undefined &&
    ranked.some((s) => s.setId !== best.setId && (kinds?.get(s.setId) ?? "batch") === "batch" && shared.has(pairKey(best.setId, s.setId)))
  if (inSetId !== undefined) {
    const own = ranked.find((s) => s.setId === inSetId)?.score ?? 0
    const clear = best.score >= MUSIC_PLACE.score && best.score - own >= MUSIC_PLACE.lead && !sharesMusic
    return clear ? { setId: best.setId, score: best.score, nextSetId: inSetId, nextScore: own, clear } : null
  }
  if (best.score < (kind === "other" ? MUSIC_SUGGEST_OTHER : MUSIC_SUGGEST)) return null
  const next = others[1]
  return {
    setId: best.setId,
    score: best.score,
    nextSetId: next?.setId ?? null,
    nextScore: next?.score ?? null,
    clear: best.score >= MUSIC_PLACE.score && (next === undefined || best.score - next.score >= MUSIC_PLACE.lead) && !sharesMusic,
  }
}

/**
 * The pairs of batch sets that share music: a read reference page of one
 * scores `MUSIC_SHARED` or more against a read reference page of the other.
 * Only the pages the pass read for those sets are compared.
 */
export function sharedMusic(plan: MusicPlanEntry[], features: ReadonlyMap<string, MusicFeatures>, pile: MusicPile): Set<string> {
  const bySet = new Map<string, Set<string>>()
  for (const entry of plan) {
    for (const c of entry.candidates) {
      if (c.kind === "other") continue
      const refs = bySet.get(c.setId) ?? new Set<string>()
      for (const id of c.referenceIds) if (features.has(id)) refs.add(id)
      bySet.set(c.setId, refs)
    }
  }
  const sets = [...bySet].sort(([a], [b]) => a.localeCompare(b))
  const pairs = new Set<string>()
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const [a, aRefs] = sets[i]
      const [b, bRefs] = sets[j]
      const shares = [...aRefs].some((x) =>
        [...bRefs].some((y) => barScore(features.get(x) as MusicFeatures, features.get(y) as MusicFeatures, pile) >= MUSIC_SHARED),
      )
      if (shares) pairs.add(pairKey(a, b))
    }
  }
  return pairs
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
    const references = (candidate.kind === "other" ? otherReferences(candidate, page, features) : candidate.referenceIds).flatMap(
      (id) => features.get(id) ?? [],
    )
    const score = musicMatch(page, references, pile)
    return score === null ? [] : [{ setId: candidate.setId, score }]
  })
}

/**
 * The read pages of another set a page is scored against: those that print
 * the page's number first, then the nearest number of bars read, at most
 * `OTHER_REFERENCE_PAGES`.
 */
function otherReferences(candidate: MusicCandidate, page: MusicFeatures, features: ReadonlyMap<string, MusicFeatures>): string[] {
  const samePage = candidate.samePage ?? 0
  const near = (ids: string[]) =>
    ids
      .filter((id) => features.has(id))
      .sort(
        (a, b) =>
          Math.abs((features.get(a) as MusicFeatures).playing - page.playing) -
            Math.abs((features.get(b) as MusicFeatures).playing - page.playing) || a.localeCompare(b),
      )
  return [...near(candidate.referenceIds.slice(0, samePage)), ...near(candidate.referenceIds.slice(samePage))].slice(0, OTHER_REFERENCE_PAGES)
}
