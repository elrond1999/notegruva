import type { LightboxChange } from "@/app/_components/lightbox-saves"
import type { SavePatch } from "@/app/_components/save-queue"
import type { StagingArea, StagingPage, StagingSection } from "@/lib/staging-area"

/**
 * What the staging area shows of a change while it is saved behind
 * (app/_components/save-queue.ts). A guess: the next render from the server
 * takes over, with the groups and suggestions worked out anew.
 */
type Patch = SavePatch<StagingArea>

/** Change every page on show; null takes the page away, and an emptied group with it. */
function mapWaiting(area: StagingArea, change: (page: StagingPage) => StagingPage | null): StagingArea {
  const map = (pages: StagingPage[]) => pages.flatMap((page) => change(page) ?? [])
  return {
    ...area,
    suggestions: area.suggestions.flatMap((suggestion) => {
      const pages = map(suggestion.pages)
      return pages.length > 0 ? [{ ...suggestion, pages }] : []
    }),
    sections: area.sections.flatMap((section) => {
      const clusters = section.clusters.flatMap((cluster) => {
        const pages = map(cluster.pages)
        return pages.length > 0 ? [{ ...cluster, pages }] : []
      })
      return clusters.length > 0 ? [{ ...section, clusters, pages: clusters.flatMap((c) => c.pages) }] : []
    }),
  }
}

/** Pages back among the loose sheets of the pile they lie in. One whose pile
 *  is not on show comes with the next render from the server. */
function toSections(area: StagingArea, pages: StagingPage[]): StagingArea {
  if (pages.length === 0) return area
  const add = (section: StagingSection): StagingSection => {
    const mine = pages.filter((page) => page.batchId === section.batchId)
    if (mine.length === 0) return section
    const loose = section.clusters.find((c) => c.kind === "loose")
    const clusters = loose
      ? section.clusters.map((c) => (c === loose ? { ...c, pages: [...c.pages, ...mine] } : c))
      : [...section.clusters, { kind: "loose" as const, label: null, pages: mine }]
    return { ...section, clusters, pages: clusters.flatMap((c) => c.pages) }
  }
  return { ...area, sections: area.sections.map(add) }
}

/** Placed in a note set: gone from here. */
export function withoutStagedPages(fileIds: readonly string[]): Patch {
  const gone = new Set(fileIds)
  return (area) => ({
    ...mapWaiting(area, (page) => (gone.has(page.id) ? null : page)),
    ignored: area.ignored.filter((page) => !gone.has(page.id)),
  })
}

/** "Ignorer" and "Ta med igjen". */
export function ignoreStagedPages(fileIds: readonly string[], ignored: boolean): Patch {
  const ids = new Set(fileIds)
  return (area) => {
    if (!ignored) {
      const back = area.ignored.filter((page) => ids.has(page.id))
      return toSections({ ...area, ignored: area.ignored.filter((page) => !ids.has(page.id)) }, back)
    }
    const taken = new Map<string, StagingPage>()
    const next = mapWaiting(area, (page) => {
      if (!ids.has(page.id)) return page
      // One verdict per page (lib/page-verdict.ts).
      taken.set(page.id, { ...page, rescanRequested: false })
      return null
    })
    return { ...next, ignored: [...area.ignored, ...taken.values()] }
  }
}

/** "Trenger ny skann" and "Fjern merket". */
export function rescanStagedPages(fileIds: readonly string[], requested: boolean): Patch {
  const ids = new Set(fileIds)
  const mark = (page: StagingPage) => (ids.has(page.id) ? { ...page, rescanRequested: requested } : page)
  return (area) => ({ ...mapWaiting(area, mark), ignored: area.ignored.map(mark) })
}

/** "Ikke her": the pages are not suggested for these sets, and lie in their pile again. */
export function withoutSuggestion(fileIds: readonly string[], setIds: readonly string[]): Patch {
  const ids = new Set(fileIds)
  const key = [...setIds].sort().join(" ")
  return (area) => {
    const back: StagingPage[] = []
    const suggestions = area.suggestions.flatMap((suggestion) => {
      if ([...suggestion.setIds].sort().join(" ") !== key) return [suggestion]
      back.push(...suggestion.pages.filter((page) => ids.has(page.id)))
      const pages = suggestion.pages.filter((page) => !ids.has(page.id))
      return pages.length > 0 ? [{ ...suggestion, pages }] : []
    })
    return toSections({ ...area, suggestions }, back)
  }
}

/** What was decided in the lightbox: only ignoring exists here. */
export function lightboxPatch(change: LightboxChange): Patch | undefined {
  if (change.kind !== "verdicts") return undefined
  const ignored = change.verdicts.filter(([, verdict]) => verdict === "ignored").map(([id]) => id)
  const kept = change.verdicts.filter(([, verdict]) => verdict !== "ignored").map(([id]) => id)
  return (area) => ignoreStagedPages(kept, false)(ignoreStagedPages(ignored, true)(area))
}
