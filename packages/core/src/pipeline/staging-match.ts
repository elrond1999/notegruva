import { printedOrderNumber } from "@notegruva/parser"
import { arrangersAgree, arrangersConflict, levenshteinSimilarity, normalizeNames, sameNumbers, titlesMatch, usableTitle } from "./group-pages.js"

/**
 * What the staging area (*Usorterte sider*) can say about its pages without
 * moving any: which note set a page may belong to, and which pages read the
 * same title as each other. A person decides; nothing here places a page.
 * See docs/spec.md, *Unsorted pages* → *Suggestions*.
 *
 * Pure: no I/O, deterministic.
 */

export interface StagedPageEvidence {
  id: string
  /** Title the parser picked for the page ("" when none). */
  title: string
  /** Arranger names the parser found on the page. */
  arrangers: string[]
  composers?: string[]
  voiceIds?: string[]
  /** Fingerprints of the print (`footerFingerprints` and `orderFingerprint`
   *  in @notegruva/parser). */
  fingerprints: string[]
  /** The song's name as the part prints it small at the top or bottom of
   *  the page, beside the page number (`runningTitles`). */
  runningTitles?: string[]
  /** Short lines at the top of the page, for a title the parser missed. */
  headerLines?: string[]
}

export interface SuggestableSet {
  id: string
  /** The set's title, or the OCR title it was grouped under. */
  title: string | null
  arrangers: string[]
  composers?: string[]
  voiceIds?: string[]
  /** The fingerprints that name a print by themselves, read on the set's
   *  pages: catalog numbers ("cat:BDM00030") and store order numbers
   *  ("order:49457"). */
  printIds: string[]
}

export type SuggestionReason =
  | { kind: "catalog"; catalog: string }
  | { kind: "order"; order: string }
  | { kind: "title"; title: string }
  | { kind: "credits-and-voice"; title: string }
  | { kind: "title-and-voice"; title: string }
  /** The bars on the page line up with the bars on pages of the set
   *  (`@notegruva/core/music`). Nothing here makes it: the web app adds it
   *  from a stored match, for a page with no suggestion from its text. */
  | { kind: "music" }

export interface PageSuggestion {
  pageId: string
  /** The sets the page may belong to: one, or several equally likely. */
  setIds: string[]
  reason: SuggestionReason
}

const CREDITED_TITLE_SIMILARITY = 0.7

/** An explicit edition label in the library need not be printed on the part. */
const VERSION_SUFFIX = / (?:v(\d{1,3})|versjon (\d{1,3}))$/
const unversioned = (title: string) => title.replace(VERSION_SUFFIX, "")
const version = (title: string) => {
  const match = VERSION_SUFFIX.exec(title)
  return match?.[1] ?? match?.[2]
}

function sameVoice(left: string, right: string): boolean {
  const [leftName, leftKey, leftNumber, leftClef, leftPart = ""] = left.split("|")
  const [rightName, rightKey, rightNumber, rightClef, rightPart = ""] = right.split("|")
  const key = (value: string) => value.replace("♭", "b").replace("♯", "#").toLowerCase()
  return leftName.toLowerCase() === rightName.toLowerCase() && leftNumber === rightNumber && leftPart === rightPart &&
    (!leftKey || !rightKey || key(leftKey) === key(rightKey)) &&
    (!leftClef || !rightClef || leftClef === rightClef)
}

/** OCR sometimes joins the forename and surname into one word. */
function sameCredit(left: string[], right: string[]): boolean {
  return arrangersAgree(left, right) || left.some((name) =>
    right.some((candidate) => name.replaceAll(" ", "") === candidate.replaceAll(" ", "")),
  )
}

const conflictingCredit = (left: string[], right: string[]) =>
  !sameCredit(left, right) && arrangersConflict(left, right)

/** Catalog numbers and store order numbers identify a print or purchase. */
const printIdsOf = (fingerprints: string[]) => fingerprints.filter((fp) => fp.startsWith("cat:") || fp.startsWith("order:"))

/** A catalog number as printed ("BDM00030"), or an order number with the
 *  store's zeros in front ("000049457"). */
function printReason(fp: string): SuggestionReason {
  return fp.startsWith("order:")
    ? { kind: "order", order: printedOrderNumber(fp.slice("order:".length)) }
    : { kind: "catalog", catalog: fp.slice("cat:".length) }
}

/**
 * The note sets each staged page may belong to, by the two signals strong
 * enough to suggest a place for a page nobody could place:
 *
 * - **The same catalog number**, letter for letter, as a page of the set. A
 *   catalog number names one print. It wins over a title: a page may print
 *   a song of a medley as its title, while the number names the medley. A
 *   store's **order number** in the margin counts the same way: every page
 *   of one purchase carries it.
 * - **The set's title**, read on the page, by the rules grouping uses
 *   (`titlesMatch`), unless the page names another arranger. The page's
 *   title first, and when that names no set, its running titles (the small
 *   line beside the page number). Running titles count only when they match
 *   one set: the line is small print, so two sets named say nothing. The
 *   numbers in a running title and the set's title must agree (`sameNumbers`).
 *
 * A near title needs both a matching credit and a matching voice. An exact
 * secondary header or an exact title without its library edition suffix
 * needs a matching voice. A secondary header may name only one title, but
 * several compatible editions of that title can be offered together. A
 * copyright line never identifies a set. `excluded`
 * says which sets not to suggest for a page: the ones a person said no to,
 * and the set a person moved the page out of. A page with no candidate is
 * left out of the result.
 */
export function suggestSetsForStagedPages(
  pages: StagedPageEvidence[],
  sets: SuggestableSet[],
  excluded: (pageId: string, setId: string) => boolean = () => false,
): PageSuggestion[] {
  const titled = sets.flatMap((set) => {
    const title = set.title ? usableTitle(set.title) : null
    return title ? [{ set, title, arrangers: normalizeNames(set.arrangers), composers: normalizeNames(set.composers ?? []) }] : []
  })
  const headerSets = new Map<string, typeof titled>()
  for (const candidate of titled) {
    for (const title of new Set([candidate.title, unversioned(candidate.title)])) {
      const matches = headerSets.get(title) ?? []
      matches.push(candidate)
      headerSets.set(title, matches)
    }
  }
  return pages.flatMap((page): PageSuggestion[] => {
    const open = (setId: string) => !excluded(page.id, setId)
    for (const fp of printIdsOf(page.fingerprints)) {
      const setIds = sets.filter((s) => open(s.id) && s.printIds.includes(fp)).map((s) => s.id)
      if (setIds.length > 0) return [{ pageId: page.id, setIds, reason: printReason(fp) }]
    }
    const arrangers = normalizeNames(page.arrangers)
    const composers = normalizeNames(page.composers ?? [])
    const acceptsCredits = (t: (typeof titled)[number]) =>
      !conflictingCredit(arrangers, t.arrangers) && !conflictingCredit(composers, t.composers)
    const compatible = titled.filter(acceptsCredits)
    const fits = (title: string) => compatible.filter((t) =>
      version(t.title) === version(title) && sameNumbers(t.title, title) && titlesMatch(t.title, title),
    )
    const hasVoice = (t: (typeof titled)[number]) =>
      page.voiceIds?.some((voice) => t.set.voiceIds?.some((candidate) => sameVoice(voice, candidate)))
    const creditAndVoice = (t: (typeof titled)[number]) =>
      (sameCredit(arrangers, t.arrangers) || sameCredit(composers, t.composers)) && hasVoice(t)
    const title = usableTitle(page.title)
    const edition = (t: (typeof titled)[number], title: string) =>
      unversioned(t.title) === title && t.title !== title && hasVoice(t)
    const exact = (title ? fits(title) : []).filter((t) => open(t.set.id))
    const versions = title ? (headerSets.get(title) ?? []).filter((t) =>
      open(t.set.id) && acceptsCredits(t) && edition(t, title),
    ) : []
    const primary = [...exact, ...versions]
    const printed = page.title.trim()
    if (primary.length > 0) {
      return [{
        pageId: page.id,
        setIds: [...new Set(primary.map((t) => t.set.id))],
        reason: {
          kind: primary.every(creditAndVoice) ? "credits-and-voice" : primary.every(hasVoice) ? "title-and-voice" : "title",
          title: printed,
        },
      }]
    }
    const headers = new Map<string, { printed: string; matches: typeof titled }>()
    for (const line of page.headerLines ?? []) {
      const header = usableTitle(line)
      if (!header || header === title || headers.has(header) || (title && version(title) && version(title) !== version(header))) continue
      const matches = (headerSets.get(header) ?? []).filter((t) => acceptsCredits(t) && hasVoice(t))
      if (matches.length > 0) headers.set(header, { printed: line.trim(), matches })
    }
    if (headers.size === 1) {
      const header = [...headers.values()][0]
      const matches = header.matches.filter((t) => open(t.set.id))
      if (matches.length > 0) return [{
        pageId: page.id,
        setIds: matches.map((t) => t.set.id),
        reason: { kind: matches.every(creditAndVoice) ? "credits-and-voice" : "title-and-voice", title: header.printed },
      }]
    }
    if (title) {
      const near = compatible.filter(
        (t) =>
          open(t.set.id) &&
          creditAndVoice(t) &&
          version(t.title) === version(title) &&
          sameNumbers(t.title, title) &&
          levenshteinSimilarity(t.title, title) >= CREDITED_TITLE_SIMILARITY,
      )
      if (near.length > 0) {
        return [{ pageId: page.id, setIds: near.map((t) => t.set.id), reason: { kind: "credits-and-voice", title: printed } }]
      }
    }
    // The running titles, when together they match one set. A set a person
    // said no to still counts as matched: the line then says nothing new.
    const read = (page.runningTitles ?? []).flatMap((printed) => {
      const running = usableTitle(printed)
      const sets = running ? fits(running) : []
      return running ? [{ printed: printed.trim(), sets }] : []
    })
    const named = [...new Set(read.flatMap((r) => r.sets.map((t) => t.set.id)))]
    if (named.length !== 1 || !open(named[0])) return []
    const by = read.find((r) => r.sets.length > 0)
    return by ? [{ pageId: page.id, setIds: named, reason: { kind: "title", title: by.printed } }] : []
  })
}

export interface SuggestionGroup {
  /** The sets every page of the group may belong to. */
  setIds: string[]
  pageIds: string[]
  /** Each distinct reason once, with print identifiers first. */
  reasons: SuggestionReason[]
}

function reasonKey(r: SuggestionReason): string {
  if (r.kind === "catalog") return `cat:${r.catalog}`
  if (r.kind === "order") return `order:${r.order}`
  if (r.kind === "music") return "music"
  return `${r.kind}:${usableTitle(r.title)}`
}

/**
 * Suggestions shown together: the pages that may belong to the same set (or
 * the same few sets), in the order the pages were given.
 */
export function groupSuggestions(suggestions: PageSuggestion[]): SuggestionGroup[] {
  const groups = new Map<string, SuggestionGroup>()
  for (const s of suggestions) {
    const key = [...s.setIds].sort().join(" ")
    const group = groups.get(key) ?? { setIds: s.setIds, pageIds: [], reasons: [] }
    group.pageIds.push(s.pageId)
    if (!group.reasons.some((r) => reasonKey(r) === reasonKey(s.reason))) group.reasons.push(s.reason)
    groups.set(key, group)
  }
  return [...groups.values()].map((g) => ({
    ...g,
    reasons: (["catalog", "order", "credits-and-voice", "title-and-voice", "title", "music"] as const).flatMap((kind) => g.reasons.filter((r) => r.kind === kind)),
  }))
}

export type StagedCluster =
  | { kind: "catalog"; catalog: string; pageIds: string[] }
  | { kind: "order"; order: string; pageIds: string[] }
  | { kind: "title"; title: string; pageIds: string[] }
  | { kind: "loose"; pageIds: string[] }

/**
 * Sort staged pages into what reads as belonging together, for a person to
 * place with one pick: pages sharing a catalog number or a store's order
 * number (named by the one its first page read), then pages reading the
 * same title (and no two arrangers), then the rest, loose. Each group in the
 * order its first page was scanned; one page alone is no group.
 *
 * The title groups were added on 2026-11-17: of the 90 pages left unsorted by
 * that day's printer sessions, 12 read "Highlights from Frozen", 5 "For the
 * first time in forever" and 4 "Musikk fra Snøfall", and no set had either
 * title yet. Scan order and a shared copyright line still group nothing.
 */
export function clusterStagedPages(
  pages: Array<{ id: string; fingerprints: string[]; title?: string; arrangers?: string[] }>,
): StagedCluster[] {
  // Exact only: BDM00030 and BDM00031 are two pieces of one series, and
  // here nothing else would catch the mix-up.
  // A page may read two numbers (a dashed one under the title and one in the
  // footer), so a group keeps every number its pages read.
  const byCatalog: Array<{ print: string; prints: Set<string>; pageIds: string[] }> = []
  for (const page of pages) {
    const catalogs = printIdsOf(page.fingerprints)
    if (catalogs.length === 0) continue
    const cluster = byCatalog.find((c) => catalogs.some((fp) => c.prints.has(fp)))
    if (cluster) {
      cluster.pageIds.push(page.id)
      for (const fp of catalogs) cluster.prints.add(fp)
    } else {
      byCatalog.push({ print: catalogs[0], prints: new Set(catalogs), pageIds: [page.id] })
    }
  }
  const catalogGroups = byCatalog.filter((c) => c.pageIds.length >= 2)
  const inCatalogGroup = new Set(catalogGroups.flatMap((c) => c.pageIds))
  const byTitle: Array<{ title: string; titles: string[]; arrangers: string[]; pageIds: string[] }> = []
  for (const page of pages) {
    if (inCatalogGroup.has(page.id)) continue
    const title = page.title ? usableTitle(page.title) : null
    if (!title) continue
    const arrangers = normalizeNames(page.arrangers ?? [])
    const cluster = byTitle.find((c) => titlesMatch(c.title, title) && !arrangersConflict(c.arrangers, arrangers))
    if (cluster) {
      cluster.pageIds.push(page.id)
      cluster.titles.push(page.title?.trim() ?? title)
      cluster.arrangers = [...new Set([...cluster.arrangers, ...arrangers])]
    } else {
      byTitle.push({ title, titles: [page.title?.trim() ?? title], arrangers, pageIds: [page.id] })
    }
  }
  const titleGroups = byTitle.filter((c) => c.pageIds.length >= 2)
  const grouped = new Set([...inCatalogGroup, ...titleGroups.flatMap((c) => c.pageIds)])
  const loose = pages.map((p) => p.id).filter((id) => !grouped.has(id))
  return [
    ...catalogGroups.map((c): StagedCluster => {
      const reason = printReason(c.print)
      return reason.kind === "order"
        ? { kind: "order", order: reason.order, pageIds: c.pageIds }
        : { kind: "catalog", catalog: c.print.slice("cat:".length), pageIds: c.pageIds }
    }),
    ...titleGroups.map((c): StagedCluster => ({ kind: "title", title: mostCommon(c.titles), pageIds: c.pageIds })),
    ...(loose.length > 0 ? [{ kind: "loose" as const, pageIds: loose }] : []),
  ]
}

/** The spelling read most often, the first one read on a tie. */
function mostCommon(values: string[]): string {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts].reduce((best, next) => (next[1] > best[1] ? next : best))[0]
}
