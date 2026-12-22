/**
 * Which pages move when some pages of a note set go to another set, and which
 * duplicate links must be cut (lib/note-set-split.ts). Pure, so it can be
 * tested without the DB.
 */

export interface MovablePage {
  id: string
  duplicateOfId: string | null
}

export interface PageMovePlan {
  /** The rows that move: the picked pages and their duplicate children. */
  movedIds: string[]
  /** Rows whose duplicate link would cross the set boundary; it is cut. */
  unlinkIds: string[]
}

/**
 * Whether pages may leave or enter the set: from its first finished analysis
 * on, also while it is analyzed again, or when it failed. Before that its pages
 * are still being sorted out, and there is nothing to pick from.
 */
export function pagesCanMove(set: { pipelineStatus: string; analyzedAt: Date | string | null }): boolean {
  return set.analyzedAt !== null || set.pipelineStatus === "done" || set.pipelineStatus === "failed"
}

/**
 * A duplicate child is the same physical page as its primary, so it follows
 * the primary. A child picked without its primary moves alone and becomes a
 * primary of its own in the target; a link to a page left behind would point
 * across sets, which nothing expects.
 *
 * `follow: false` moves exactly the named pages: an undo must not take along a
 * page that has since been found to be a duplicate of one of them.
 */
export function planPageMove(
  pages: MovablePage[],
  selectedIds: ReadonlySet<string>,
  { follow = true }: { follow?: boolean } = {},
): PageMovePlan {
  const moved = new Set(pages.filter((p) => selectedIds.has(p.id)).map((p) => p.id))
  for (const p of pages) {
    if (follow && p.duplicateOfId != null && moved.has(p.duplicateOfId)) moved.add(p.id)
  }
  const unlinkIds = pages
    .filter((p) => p.duplicateOfId != null && moved.has(p.id) !== moved.has(p.duplicateOfId))
    .map((p) => p.id)
  return { movedIds: pages.filter((p) => moved.has(p.id)).map((p) => p.id), unlinkIds }
}
