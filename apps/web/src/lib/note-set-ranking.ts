/**
 * The order of the rows on the home page. The director has many note sets,
 * some nearly done and some just a few loose pages, and wants the ones most
 * likely to get finished at the top, so effort goes where it pays off
 * (docs/use-cases.md, *Workflow* → *Home page*).
 *
 * Three orders, picked with the chips above the list:
 *
 * - `closest` (default): sets still being read first (they are moving), then
 *   reviewed sets with an overview page (they only wait for the upload). Then
 *   the sets in review with an overview page, since only those can be checked
 *   against a voice list. Then every set without one, reviewed ones first.
 *   Failed sets last. Inside each of these by stage (ready before missing
 *   voices), then by the share of voices found, then by page count.
 * - `pages`: most pages first.
 * - `newest`: latest change first.
 *
 * Pure and client-safe: the browser re-sorts on a chip click with no round trip.
 */

import type { NoteSetStatus } from "./note-set-status"

export type NoteSetSortKey = "closest" | "pages" | "newest"

export const NOTE_SET_SORT_KEYS: readonly NoteSetSortKey[] = ["closest", "pages", "newest"]

export const NOTE_SET_SORT_LABEL: Record<NoteSetSortKey, string> = {
  closest: "Nærmest ferdig",
  pages: "Flest sider",
  newest: "Nyeste",
}

export const DEFAULT_NOTE_SET_SORT: NoteSetSortKey = "closest"

/** What the order needs to know about one set. */
export interface NoteSetRankInput {
  status: NoteSetStatus
  /** Voices with a scan, and voices on the overview page (0 when there is none). */
  voicesFound: number
  voicesTotal: number
  fileCount: number
  /** When the set last changed, epoch ms. */
  changedAt: number
  /** The page section the set sits in (0 = top). Compared first under every
   *  key, so one order over the whole page (for shift-click ranges) keeps
   *  the sections apart. Absent means 0. */
  group?: number
}

/**
 * Order for `closest`: lower comes first. A set with no overview page goes
 * below every set in review that has one, whatever its stage, reviewed ones
 * too: "ready" with no voice list to check against is a weaker claim than
 * "missing voices" against a list. A set holding only a cover is reviewed
 * (no page waits for a verdict) and must not sit at the top.
 */
function closestRank(set: NoteSetRankInput): number {
  const noOverview = set.voicesTotal <= 0
  switch (set.status) {
    case "collecting":
    case "processing":
      return 0
    case "reviewed":
      return noOverview ? 4 : 1
    case "in_review":
      return noOverview ? 5 : 2
    case "missing_voices":
      return noOverview ? 6 : 3
    case "failed":
      return 7
    case "syncing":
      return 8
    case "synced":
      return 9
  }
}

/** Share of voices found, 0..1. Unknown (no overview) counts as -1, below any known share. */
export function voiceShare(set: Pick<NoteSetRankInput, "voicesFound" | "voicesTotal">): number {
  if (set.voicesTotal <= 0) return -1
  return Math.min(1, set.voicesFound / set.voicesTotal)
}

/** Negative when `a` goes above `b`. */
export function compareNoteSets(a: NoteSetRankInput, b: NoteSetRankInput, key: NoteSetSortKey): number {
  const byGroup = (a.group ?? 0) - (b.group ?? 0)
  if (byGroup !== 0) return byGroup
  const byPages = b.fileCount - a.fileCount
  const byNewest = b.changedAt - a.changedAt
  const byShare = voiceShare(b) - voiceShare(a)
  switch (key) {
    case "pages":
      return byPages || byShare || byNewest
    case "newest":
      return byNewest || byPages
    case "closest":
      return closestRank(a) - closestRank(b) || byShare || byPages || byNewest
  }
}

/** The ids in the chosen order. Ids with no rank input keep their place at the end. */
export function sortNoteSetIds(
  ids: readonly string[],
  ranks: Readonly<Record<string, NoteSetRankInput>>,
  key: NoteSetSortKey,
): string[] {
  return ids
    .map((id, index) => ({ id, index, rank: ranks[id] }))
    .sort((a, b) => {
      if (!a.rank || !b.rank) return (a.rank ? 0 : 1) - (b.rank ? 0 : 1) || a.index - b.index
      return compareNoteSets(a.rank, b.rank, key) || a.index - b.index
    })
    .map((x) => x.id)
}

/** A stored sort key, or the default for anything else. */
export function parseNoteSetSortKey(value: unknown): NoteSetSortKey {
  return NOTE_SET_SORT_KEYS.find((k) => k === value) ?? DEFAULT_NOTE_SET_SORT
}
