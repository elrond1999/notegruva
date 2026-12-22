/**
 * Which pages the set's page shows, from the server's last render and what the
 * tab has seen since. A set keeps its last result while it is analyzed again
 * (docs/use-cases.md, *Guiding principle*), so a page that has been through an
 * analysis is shown as that left it, also while it is read once more.
 */
import type { PageEntry } from "@/app/_components/types"
import { isFinished } from "./progress-poll-model"

export interface SetPages {
  /** In the server's order, then the pages only this tab knows (an upload). */
  pages: PageEntry[]
  /** Pages shown with their last result while they are read again. */
  readAgain: ReadonlySet<string>
}

/**
 * `tracked` are the pages the tab follows while they are read: its copy is
 * newer than the server's render, but can lack what only a render has.
 * `withResult` are the pages that have a cleaned image from before.
 */
export function mergeSetPages(
  server: readonly PageEntry[],
  tracked: readonly PageEntry[],
  withResult: ReadonlySet<string>,
): SetPages {
  const trackedById = new Map(tracked.map((p) => [p.id, p]))
  const readAgain = new Set<string>()
  const pages = server.map((page) => {
    const live = trackedById.get(page.id)
    const now = live ? { ...page, ...live } : page
    if (isFinished(now.cleanStatus) || !withResult.has(page.id)) return now
    readAgain.add(page.id)
    return { ...page, cleanStatus: "done" as const, activeStage: null }
  })
  const onServer = new Set(server.map((p) => p.id))
  return { pages: [...pages, ...tracked.filter((p) => !onServer.has(p.id))], readAgain }
}

/**
 * The pages the voice table is made of. While a set with a result is analyzed
 * again, a page that came after that result has no voice yet: it is left out
 * until the new result places it, unless a person gave it one. All of them
 * otherwise.
 */
export function pagesWithResult(
  pages: readonly PageEntry[],
  { analyzing, isNew }: { analyzing: boolean; isNew: (page: PageEntry) => boolean },
): PageEntry[] {
  if (!analyzing) return [...pages]
  return pages.filter(
    (p) => !isNew(p) || p.pageCategorySource === "manual" || p.assignedInstrumentSource === "manual",
  )
}
