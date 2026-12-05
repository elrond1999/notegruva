import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex } from "@radix-ui/themes"
import { BatchCard } from "./batch-card"
import type { BatchDocumentSummary, BatchSetSummary, BatchSummary } from "@/lib/batch-summary"

export default { title: "Batch Card" } satisfies Meta

const at = new Date("2026-10-16T14:02:00")

function doc(
  name: string,
  pages: Partial<BatchDocumentSummary["pages"]> & { total: number },
  destinations: BatchDocumentSummary["destinations"] = [],
): BatchDocumentSummary {
  return {
    id: name,
    name,
    size: 1_830_000,
    receivedAt: at,
    pages: { done: pages.total, failed: 0, active: 0, ...pages },
    destinations,
    unsorted: 0,
  }
}

function set(id: string, title: string | null, extra: Partial<BatchSetSummary> = {}): BatchSetSummary {
  return {
    id,
    title,
    kind: "new",
    reviewReason: null,
    reviewCandidates: [],
    pipelineStatus: "done",
    status: "voices_complete",
    statusDetail: null,
    statusWarning: null,
    newMarker: "set",
    pagesAddedAfterSync: false,
    ...extra,
  }
}

const base: BatchSummary = {
  id: "b1",
  channel: "sftp",
  status: "grouped",
  state: "ready",
  createdAt: at,
  notifiedAt: new Date("2026-10-16T14:31:00"),
  stagingNoteSetId: "s",
  unsortedPages: 0,
  scanCutPages: 0,
  documents: [
    doc("scan_0001.pdf", { total: 12 }, [{ id: "a", title: "Loch Lomond", pages: 12 }]),
    doc("scan_0002.pdf", { total: 9 }, [
      { id: "a", title: "Loch Lomond", pages: 4 },
      { id: "b", title: "Amazing Grace", pages: 5 },
    ]),
    doc("scan_0003.pdf", { total: 3, done: 2, failed: 1 }, [{ id: "c", title: null, pages: 3 }]),
  ],
  sets: [
    set("a", "Loch Lomond", {
      kind: "added",
      newMarker: "pages",
      pagesAddedAfterSync: true,
      status: "missing_voices",
      statusDetail: "mangler Tuba",
    }),
    // Ready, with pages that got no voice.
    set("b", "Amazing Grace", { statusDetail: "22 av 22 stemmer", statusWarning: "5 sider uten stemme" }),
    // Already opened: the kind badge takes over from the marker.
    set("d", "Highland Cathedral", { kind: "added", newMarker: null }),
    set("c", null, { kind: "review", reviewReason: "no-title", reviewCandidates: [] }),
  ],
}

/** Stand-ins for the controls, which import server actions. */
const sortNow = (
  <Button size="1" variant="soft">
    Sorter nå
  </Button>
)
const retry = () => (
  <Button size="1" variant="soft" color="gray">
    Prøv igjen
  </Button>
)
const review = (s: BatchSetSummary) =>
  s.reviewReason ? (
    <Flex gap="2">
      <Button size="1" variant="soft">
        Behold som nytt notesett
      </Button>
      <Button size="1" variant="soft" color="gray">
        Hører til…
      </Button>
    </Flex>
  ) : null

export const Ready: StoryFn = () => (
  <BatchCard
    batch={base}
    documentActions={(d) => (d.pages.failed > 0 ? retry() : null)}
    setActions={review}
  />
)

const place = (
  <Flex gap="2">
    <Button size="1" variant="soft">
      Nytt notesett
    </Button>
    <Button size="1" variant="soft" color="gray">
      Hører til…
    </Button>
  </Flex>
)

const placeAll = (
  <Flex gap="2">
    <Button size="1" variant="soft">
      Nytt notesett av alle
    </Button>
    <Button size="1" variant="soft" color="gray">
      Alle hører til…
    </Button>
  </Flex>
)

/** Sorting read no title on two of the files: their pages wait here. */
export const Unsorted: StoryFn = () => (
  <BatchCard
    batch={{
      ...base,
      unsortedPages: 9,
      scanCutPages: 0,
      documents: [
        doc("scan_0001.pdf", { total: 12 }, [{ id: "a", title: "Loch Lomond", pages: 12 }]),
        { ...doc("scan_0002.pdf", { total: 7 }), unsorted: 7 },
        { ...doc("scan_0003.pdf", { total: 5 }, [{ id: "a", title: "Loch Lomond", pages: 3 }]), unsorted: 2 },
      ],
      sets: [set("a", "Loch Lomond")],
    }}
    unsortedActions={placeAll}
    documentActions={(d) => (d.unsorted > 0 ? place : null)}
  />
)

export const Receiving: StoryFn = () => (
  <BatchCard
    batch={{
      ...base,
      status: "open",
      state: "receiving",
      notifiedAt: null,
      documents: [doc("scan_0001.pdf", { total: 12, done: 7, active: 5 }), doc("scan_0002.pdf", { total: 0, done: 0 })],
      sets: [],
    }}
    sortNow={sortNow}
  />
)

export const Sorting: StoryFn = () => (
  <BatchCard
    batch={{
      ...base,
      status: "closed",
      state: "sorting",
      notifiedAt: null,
      documents: base.documents.map((d) => ({ ...d, destinations: [] })),
      sets: [],
    }}
  />
)

export const Processing: StoryFn = () => (
  <BatchCard
    batch={{
      ...base,
      state: "processing",
      notifiedAt: null,
      channel: "email",
      sets: [
        set("a", "Loch Lomond", { pipelineStatus: "analyzing", status: "processing", newMarker: null }),
      ],
    }}
  />
)

export const Empty: StoryFn = () => (
  <BatchCard batch={{ ...base, state: "empty", channel: "upload", documents: [], sets: [], notifiedAt: null }} />
)

/** The files page: several batches stacked, newest first. */
export const InContext: StoryFn = () => (
  <Flex direction="column" gap="4" style={{ maxWidth: 1100 }}>
    <BatchCard
      batch={{
        ...base,
        id: "b2",
        status: "open",
        state: "receiving",
        notifiedAt: null,
        createdAt: new Date("2026-10-16T15:40:00"),
        documents: [doc("scan_0004.pdf", { total: 6, done: 2, active: 4 })],
        sets: [],
      }}
      sortNow={sortNow}
    />
    <BatchCard batch={base} documentActions={(d) => (d.pages.failed > 0 ? retry() : null)} setActions={review} />
  </Flex>
)

/** The scanner cut the pages: said at the top of the card. */
export const ScanCutOff: StoryFn = () => <BatchCard batch={{ ...base, scanCutPages: 44 }} />
