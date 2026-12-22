import type { PageEntry } from "./types"

/**
 * The version a member picked for a page ("Bruk denne", or Enter on an older
 * version) while the lightbox is open. Each pick is saved the moment it
 * is made; this is only what the lightbox shows until a server render has it.
 *
 * Picks used to be held back and sent when the lightbox closed. Anything that
 * took the lightbox away without its close button (a new analysis of the set,
 * the browser's back) lost them, while the approval on the picked version,
 * saved at once, stayed: a page approved on a version the set did not use.
 *
 * Keyed by the page's id in the data on screen: the version that data has in
 * use (`RenderedItem.groupId`). No entry means that version.
 */
export type VersionPicks = ReadonlyMap<string, string>

export interface VersionPick {
  picks: VersionPicks
  /** The version to use from now on, and the one it takes over from. */
  keep: string
  demote: string
}

function withPick(picks: VersionPicks, pageId: string, versionId: string): VersionPicks {
  const next = new Map(picks)
  if (versionId === pageId) next.delete(pageId)
  else next.set(pageId, versionId)
  return next
}

/** Use `versionId` for the page. Null when it is in use already. */
export function pickVersion(picks: VersionPicks, pageId: string, versionId: string): VersionPick | null {
  const demote = picks.get(pageId) ?? pageId
  if (demote === versionId) return null
  return { picks: withPick(picks, pageId, versionId), keep: versionId, demote }
}

/** The save of `pick` failed: back to the version before it, unless another was picked since. */
export function undoPick(
  picks: VersionPicks,
  pageId: string,
  pick: Pick<VersionPick, "keep" | "demote">,
): VersionPicks {
  if ((picks.get(pageId) ?? pageId) !== pick.keep) return picks
  return withPick(picks, pageId, pick.demote)
}

/**
 * Drop the picks a new server render has: its page now goes by the picked
 * version's id. One that stayed would come back to life if the member picks
 * the first version again. Returns the same map when nothing goes.
 */
export function prunePicks(
  picks: VersionPicks,
  pages: ReadonlyArray<Pick<PageEntry, "id" | "duplicateOfId">>,
): VersionPicks {
  if (picks.size === 0) return picks
  const inUse = new Set(pages.filter((p) => !p.duplicateOfId).map((p) => p.id))
  const kept = [...picks].filter(([pageId]) => inUse.has(pageId))
  return kept.length === picks.size ? picks : new Map(kept)
}
