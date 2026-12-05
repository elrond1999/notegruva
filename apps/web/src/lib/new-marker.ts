/**
 * The "Ny" / "Nye sider" marker on a note set: it arrived through a batch,
 * or got pages from one, and nobody in the org has opened it since. The
 * set's own page stamps `last_opened_at` when a member opens it, which
 * clears the marker. See docs/use-cases.md, *Workflow* → *1*.
 *
 * Pure, so the home page, the files view and the stories share one rule.
 */
export type NewMarker = "set" | "pages" | null

export interface NewMarkerInput {
  /** The batch the set came from, when it was created by sorting. */
  ingestBatchId: string | null
  /** Last time sorting (or a review decision) added pages to the set. */
  pagesAddedAt: Date | null
  /** Last time a member opened the set's page. */
  lastOpenedAt: Date | null
}

export function newMarker(set: NewMarkerInput): NewMarker {
  if (set.lastOpenedAt === null) {
    if (set.ingestBatchId !== null) return "set"
    return set.pagesAddedAt !== null ? "pages" : null
  }
  if (set.pagesAddedAt !== null && set.pagesAddedAt > set.lastOpenedAt) return "pages"
  return null
}

export const NEW_MARKER_TEXT: Record<Exclude<NewMarker, null>, string> = {
  set: "Ny",
  pages: "Nye sider",
}
