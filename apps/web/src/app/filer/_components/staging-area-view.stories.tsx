import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import type { StagingArea, StagingSection } from "@/lib/staging-area"
import { StagingAreaView } from "./staging-area-view"

export default { title: "Staging Area" } satisfies Meta

// Storybook answers /api/files/<id>/image with a fake sheet (.storybook/main.ts);
// the layout, the tick boxes and the bar are what these stories show.
const pages = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i + 1}`,
    name: `${prefix}-side-${i + 1}.png`,
    status: "done" as const,
    updatedAt: null,
    hasOriginal: false,
    duplicateIds: [],
  }))

const sections: StagingSection[] = [
  {
    batchId: "b1",
    channel: "sftp",
    label: "Skanning fra skriveren",
    createdAt: new Date("2026-10-29T13:02:00Z"),
    movedFrom: null,
    pages: pages("s", 7),
    clusters: [{ kind: "loose", label: null, pages: pages("s", 7) }],
    scanCutPages: 0,
  },
  {
    batchId: "b2",
    channel: "moved",
    label: "Flyttet fra «Loch Lomond»",
    createdAt: new Date("2026-10-30T08:10:00Z"),
    movedFrom: { id: "set1", title: "Loch Lomond" },
    pages: pages("m", 3),
    clusters: [{ kind: "loose", label: null, pages: pages("m", 3) }],
    scanCutPages: 0,
  },
]

const pickable = [
  { id: "set1", title: "Loch Lomond", arranger: ["Ola Nordmann"] },
  { id: "set2", title: "The Great Locomotive Chase", arranger: null },
  { id: "set3", title: "Highlights from Frozen", arranger: ["Sean O'Loughlin"] },
  { id: "set4", title: "Loch Lomond", arranger: ["Frank Ticheli"] },
]

const wait = () => new Promise((r) => setTimeout(r, 400))
const handlers = {
  onPlace: async () => {
    await wait()
    return { noteSetId: "set2" }
  },
  onAccept: async () => {
    await wait()
    return { ok: true as const }
  },
  onDismiss: async () => {
    await wait()
  },
  onRerunOcr: async (fileIds: string[]) => {
    await wait()
    return { queued: fileIds.length }
  },
  onResort: async (fileIds: string[]) => {
    await wait()
    return { noteSetIds: ["set2"], sorted: fileIds.length }
  },
  onRotate: async (pages: Array<{ id: string }>) => {
    await wait()
    return { turned: pages.length, failed: 0 }
  },
  onIgnore: async (fileIds: string[]) => {
    await wait()
    return { changed: fileIds.length }
  },
  onRescan: async (fileIds: string[]) => {
    await wait()
    return { changed: fileIds.length }
  },
}

const area = (over: Partial<StagingArea>): StagingArea => ({
  suggestions: [],
  sections: [],
  ignored: [],
  ...over,
  ocrTextByPageId: over.ocrTextByPageId ?? {},
})

/** Two holders, one selection across both: shift-click or Shift+arrow from
 *  the first grid into the second ticks pages in both. */
export const TwoSections: StoryFn = () => (
  <StagingAreaView area={area({ sections })} pickable={pickable} {...handlers} />
)

export const Empty: StoryFn = () => <StagingAreaView area={area({})} pickable={pickable} {...handlers} />

/** A wrong-format scan: the sheets marked one by one, a group where the catalog
 *  number proves one, and the rest loose. */
const cut = (prefix: string, n: number) => pages(prefix, n).map((page) => ({ ...page, scanCut: true }))
const clusteredPages = { group: cut("g", 5), loose: [...cut("l", 3), ...pages("k", 2)] }

export const GroupsAndLooseSheets: StoryFn = () => (
  <StagingAreaView
    area={area({
      sections: [
        {
          batchId: "b3",
          channel: "sftp",
          label: "Skanning fra skriveren",
          createdAt: new Date("2026-11-05T15:58:00Z"),
          movedFrom: null,
          pages: [...clusteredPages.group, ...clusteredPages.loose],
          clusters: [
            { kind: "catalog", label: "BDM00030", pages: clusteredPages.group },
            { kind: "loose", label: null, pages: clusteredPages.loose },
          ],
          scanCutPages: 8,
        },
      ],
    })}
    pickable={[]}
    {...handlers}
  />
)

/** Pages that may belong to sets that exist come first, one group per set
 *  (one that fits two sets equally offers the pick), then the holder's pages
 *  that read one title together, then the loose ones. The printer session of
 *  2026-11-16 looked like this once a "Highlights from Frozen" set existed. */
const frozen = pages("f", 6)
const titled = pages("t", 4)
const loose = pages("l", 5)
export const Suggestions: StoryFn = () => (
  <StagingAreaView
    area={area({
      suggestions: [
        {
          setIds: ["set3"],
          pages: frozen,
          reasons: [{ kind: "title", title: "HIGHLIGHTS FROM FROZEN" }],
        },
        {
          setIds: ["set1", "set4"],
          pages: pages("d", 2),
          reasons: [{ kind: "title", title: "Loch Lomond" }],
        },
        {
          setIds: ["set2"],
          pages: pages("c", 1),
          reasons: [{ kind: "catalog", catalog: "EMR40049" }],
        },
      ],
      sections: [
        {
          batchId: "b4",
          channel: "sftp",
          label: "Skanning fra skriveren",
          createdAt: new Date("2026-11-16T14:20:00Z"),
          movedFrom: null,
          pages: [...titled, ...loose],
          clusters: [
            { kind: "title", label: "Musikk fra Snøfall", pages: titled },
            { kind: "loose", label: null, pages: loose },
          ],
          scanCutPages: 0,
        },
      ],
    })}
    pickable={pickable}
    {...handlers}
  />
)

/** Two pages marked for a new scan, and two licence pages a person ignored:
 *  kept at the bottom, out of the count, shown on "Vis". */
export const IgnoredAndRescan: StoryFn = () => {
  const marked = pages("s", 4).map((p, i) => (i < 2 ? { ...p, rescanRequested: true } : p))
  return (
    <StagingAreaView
      area={area({
        sections: [{ ...sections[0], pages: marked, clusters: [{ kind: "loose", label: null, pages: marked }] }],
        ignored: pages("i", 2),
      })}
      pickable={pickable}
      {...handlers}
    />
  )
}
