import { useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { applyPatches, type SavePatch } from "@/app/_components/save-queue"
import type { PickableSet } from "@/app/notesett/_components/note-set-picker"
import type { StagingArea, StagingSection } from "@/lib/staging-area"
import { StagingAreaView, type SavedBehind } from "./staging-area-view"
import { ignoreStagedPages, rescanStagedPages, withoutStagedPages, withoutSuggestion } from "./staging-patches"

export default { title: "Staging Area" } satisfies Meta

// Storybook answers /api/files/<id>/image with a fake sheet (.storybook/main.ts);
// the layout, the tick boxes and the bar are what these stories show.
const PILE_OF: Record<string, string> = { s: "b1", i: "b1", m: "b2", f: "b4", d: "b4", c: "b4", t: "b4" }
const pages = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i + 1}`,
    name: `${prefix}-side-${i + 1}.png`,
    status: "done" as const,
    updatedAt: null,
    hasOriginal: false,
    duplicateIds: [],
    batchId: PILE_OF[prefix],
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

/** The view with a host that keeps what is decided, as the save queue does. */
function Host({ area: served, pickable: sets = pickable }: { area: StagingArea; pickable?: PickableSet[] }) {
  const [patches, setPatches] = useState<SavePatch<StagingArea>[]>([])
  const keep = (patch: SavePatch<StagingArea>, then?: SavedBehind) => {
    setPatches((now) => [...now, patch])
    void wait().then(() => then?.onSaved?.())
  }
  return (
    <StagingAreaView
      area={applyPatches(served, patches)}
      pickable={sets}
      onPlace={(fileIds, target, then) => {
        keep(withoutStagedPages(fileIds), then)
        return target.kind === "new" ? "set2" : target.noteSetId
      }}
      onAccept={(fileIds, _noteSetId, then) => keep(withoutStagedPages(fileIds), then)}
      onDismiss={(fileIds, setIds) => keep(withoutSuggestion(fileIds, setIds))}
      onIgnore={(fileIds, ignored) => keep(ignoreStagedPages(fileIds, ignored))}
      onRescan={(fileIds, requested) => keep(rescanStagedPages(fileIds, requested))}
      onRerunOcr={async (fileIds) => {
        await wait()
        return { queued: fileIds.length }
      }}
      onResort={async (fileIds) => {
        await wait()
        return { noteSetIds: ["set2"], sorted: fileIds.length }
      }}
      onRotate={async (turned) => {
        await wait()
        return { turned: turned.length, failed: 0 }
      }}
    />
  )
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
  <Host area={area({ sections })} />
)

export const Empty: StoryFn = () => <Host area={area({})} />

/** A wrong-format scan: the sheets marked one by one, a group where the catalog
 *  number proves one, and the rest loose. */
const cut = (prefix: string, n: number) => pages(prefix, n).map((page) => ({ ...page, scanCut: true }))
const clusteredPages = { group: cut("g", 5), loose: [...cut("l", 3), ...pages("k", 2)] }

export const GroupsAndLooseSheets: StoryFn = () => (
  <Host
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
  <Host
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
  />
)

/** Two pages marked for a new scan, and two licence pages a person ignored:
 *  kept at the bottom, out of the count, shown on "Vis". */
export const IgnoredAndRescan: StoryFn = () => {
  const marked = pages("s", 4).map((p, i) => (i < 2 ? { ...p, rescanRequested: true } : p))
  return (
    <Host
      area={area({
        sections: [{ ...sections[0], pages: marked, clusters: [{ kind: "loose", label: null, pages: marked }] }],
        ignored: pages("i", 2),
      })}
    />
  )
}
