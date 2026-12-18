import { isMovementTitle, type ParseResult, type Credits } from "@notegruva/parser"
import { isCatalogCreditTitle, titlesMatch, usableTitle } from "../group-pages.js"

export interface MergedMetadata {
  title: string
  credits: Credits
  /** Confidence score of the merged result (0–1). */
  confidence: number
}

export interface MergeStageInput {
  parseResults: ParseResult[]
}

/** Where the merged title came from: a clear header vote across pages, a
 *  cover or overview page, a weak header vote, or nowhere. */
export type MergedTitleSource = "headers" | "cover" | "vote" | "none"

export interface MergeStageOutput {
  merged: MergedMetadata
  titleSource: MergedTitleSource
}

/**
 * Merge stage: combine ParseResults from all files in a note set.
 * Picks the title most pages print in their header when that vote is
 * clear, else the title from cover pages, falling back to score pages,
 * then to the weak header vote. Credits come from the result with highest
 * overall confidence.
 */
export function executeMergeStage(
  input: MergeStageInput,
): MergeStageOutput {
  const { parseResults } = input

  if (parseResults.length === 0) {
    return {
      merged: {
        title: "",
        credits: { composers: [], lyricists: [], arrangers: [], recordingArtists: [] },
        confidence: 0,
      },
      titleSource: "none",
    }
  }

  // Pick the result with highest overall confidence for credits
  let best = parseResults[0]
  for (const pr of parseResults) {
    if (pr.confidence.overall > best.confidence.overall) {
      best = pr
    }
  }

  // Title: prefer cover pages (definitive source), fall back to score pages
  const coverResults = parseResults.filter((pr) => pr.pageType === "cover")
  const scoreResults = parseResults.filter((pr) => pr.pageType === "overview" || pr.pageType === "score")
  const titlePages = coverResults.length > 0 ? coverResults : scoreResults
  // A cover or overview page that reads a movement title names one part of
  // the piece (see `pieceTitles`). Where there is one, only the title pages
  // that read a usable title of another kind are asked; when none does, the
  // header vote goes first and the movement is the last resort. Checked on
  // 2026-11-21: just dropping the movement pages left the pick to the next
  // cover, which read "D o 0" and a chord line on three real sets.
  const movementPages = titlePages.filter((pr) => isMovementTitle(pr.title))
  const namingPages = titlePages.filter((pr) => !isMovementTitle(pr.title) && usableTitle(pr.title) !== null)
  const titleCandidates = movementPages.length > 0 ? namingPages : titlePages.filter((pr) => !isCatalogCreditTitle(pr.title))
  let titleSource = titleCandidates.length > 0 ? titleCandidates[0] : null
  if (titleSource) {
    for (const pr of titleCandidates) {
      if (pr.confidence.title > titleSource.confidence.title) {
        titleSource = pr
      }
    }
  }

  // Merge unique arrangers from all results
  const allArrangers = new Set<string>()
  for (const pr of parseResults) {
    for (const a of pr.credits.arrangers) {
      allArrangers.add(a)
    }
  }

  const pageTitles = pieceTitles(parseResults.map((pr) => pr.title))
  const fromHeaders = clearHeaderTitle(pageTitles)
  const fromCover = titleSource?.title ?? ""
  const fromVote = voteTitleFromPages(pageTitles)
  const fromMovement = movementPages[0]?.title ?? ""
  const [title, source]: [string, MergedTitleSource] = fromHeaders
    ? [fromHeaders, "headers"]
    : fromCover
      ? [fromCover, "cover"]
      : fromVote
        ? [fromVote, "vote"]
        : fromMovement
          ? [fromMovement, "cover"]
          : ["", "none"]

  const merged: MergedMetadata = {
    title,
    credits: {
      ...best.credits,
      arrangers: allArrangers.size > 0 ? [...allArrangers] : best.credits.arrangers,
    },
    confidence: best.confidence.overall,
  }

  return { merged, titleSource: source }
}

/**
 * The page titles that can name the piece: not the movement titles
 * (`isMovementTitle`: "17. We Wish You A Merry Christmas", "VI More Like a
 * Canon"), which name one movement of a suite or one song of a book. On
 * 2026-11-19 a book's parts were named after its 17th song, read on ten
 * pages, though six pages read "18 Christmas Songs". When the pages read
 * nothing but movement titles, those are all there is, and they vote.
 */
export function pieceTitles(titles: string[]): string[] {
  const naming = titles.filter((title) => !isMovementTitle(title))
  return naming.some((title) => usableTitle(title) !== null) ? naming : titles
}

/** A header vote is clear with at least this many pages behind it... */
const MIN_HEADER_VOTES = 3
/** ...and this many times the votes of the strongest other title. */
const HEADER_VOTE_MARGIN = 2

interface TitleVote {
  /** Normalized title (`usableTitle`). */
  key: string
  /** Each spelling OCR read, with its count. */
  spellings: Map<string, number>
  votes: number
}

/** Tally page titles on their normalized form, most votes first. Ties keep
 *  the earliest page first. */
function tallyTitles(titles: string[]): TitleVote[] {
  const votes = new Map<string, Map<string, number>>()
  for (const title of titles) {
    const key = usableTitle(title)
    if (!key) continue
    const spellings = votes.get(key) ?? new Map<string, number>()
    spellings.set(title.trim(), (spellings.get(title.trim()) ?? 0) + 1)
    votes.set(key, spellings)
  }
  return [...votes]
    .map(([key, spellings]) => ({
      key,
      spellings,
      votes: [...spellings.values()].reduce((sum, n) => sum + n, 0),
    }))
    .sort((a, b) => b.votes - a.votes)
}

function mostCommonSpelling(vote: TitleVote): string {
  return [...vote.spellings.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0]
}

/** Pages that must read the title without the number before it is dropped. */
const MIN_BARE_TITLE_VOTES = 2

/**
 * The vote to name the set after: the winner, or the same title without the
 * number in front of it when enough pages read it that way. A band writes
 * its archive number beside the title by hand, and OCR reads handwriting on
 * some pages only: on 2026-12-03 a set was named "239 snow white fantasy"
 * (14 pages read the number, 4 did not). A number the publisher printed as
 * part of the title ("18 Christmas Songs") is read on every
 * page, so it stays.
 */
function withoutArchiveNumber(winner: TitleVote, votes: TitleVote[]): TitleVote {
  const bareKey = winner.key.replace(/^(?:\d+ )+/, "")
  if (bareKey === winner.key) return winner
  const bare = votes.find((v) => v.key === bareKey)
  return bare && bare.votes >= MIN_BARE_TITLE_VOTES ? bare : winner
}

/**
 * The title most pages print in their header, when the vote is clear: at
 * least MIN_HEADER_VOTES pages and HEADER_VOTE_MARGIN times the votes of
 * any title that names another piece. Variants of the winner ("LEARNING
 * CONCEPTS-A CHRISTMAS SUITE" next to "A CHRISTMAS SUITE") don't count
 * against it. Part pages are many and print the title the same way, so
 * this beats a cover, where OCR reads stylized title art worst. Returns ""
 * when the vote is not clear.
 */
export function clearHeaderTitle(titles: string[]): string {
  const votes = tallyTitles(titles)
  const [winner, ...rest] = votes
  if (!winner || winner.votes < MIN_HEADER_VOTES) return ""
  const rival = rest.find((v) => !titlesMatch(v.key, winner.key))
  if (rival && winner.votes < rival.votes * HEADER_VOTE_MARGIN) return ""
  return mostCommonSpelling(withoutArchiveNumber(winner, votes))
}

/**
 * Best-effort title for a set with no cover or overview page: the title
 * most pages print in their header. Pages vote on the normalized form, so
 * OCR casing and punctuation don't split the vote, and the winner is shown
 * in its most common spelling. Ties go to the earliest page.
 */
export function voteTitleFromPages(titles: string[]): string {
  const votes = tallyTitles(titles)
  return votes[0] ? mostCommonSpelling(withoutArchiveNumber(votes[0], votes)) : ""
}
