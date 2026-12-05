import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { useState } from "react"
import { Flex } from "@radix-ui/themes"
import { PageThumbnail } from "./page-thumbnail"
import type { PageEntry } from "./types"
import { useMultiSelect } from "./use-multi-select"

export default { title: "Page Thumbnail" } satisfies Meta

// Storybook answers /api/files/<id>/image with a fake sheet (.storybook/main.ts),
// so each page shows its id; the chrome around it is what these stories show.
const page = (id: string, extra: Partial<PageEntry> = {}): PageEntry => ({
  id,
  name: `side-${id}.png`,
  jobId: "",
  cleanStatus: "done",
  activeStage: null,
  pageCategory: "instrument",
  ...extra,
})

const noop = () => {}

const grid = { display: "grid", gridTemplateColumns: "repeat(4, 160px)", gap: "var(--space-3)" } as const

export const Normal: StoryFn = () => (
  <div style={grid}>
    <PageThumbnail page={page("1")} onClick={noop} />
    <PageThumbnail page={page("2", { pageCategory: "cover" })} onClick={noop} />
    <PageThumbnail page={page("3", { pageCategory: null, isNew: true })} onClick={noop} />
    <PageThumbnail page={page("4", { ignoredAt: "2026-10-25" })} onClick={noop} />
  </div>
)

/** Page review (lib/page-verdict.ts): approved, needs a rescan, not looked
 *  at yet, ignored. */
export const Review: StoryFn = () => (
  <div style={grid}>
    <PageThumbnail page={page("1", { pageApprovedAt: "2026-11-02" })} onClick={noop} />
    <PageThumbnail page={page("2", { rescanRequestedAt: "2026-11-02" })} onClick={noop} />
    <PageThumbnail page={page("3")} onClick={noop} />
    <PageThumbnail page={page("4", { ignoredAt: "2026-11-02" })} onClick={noop} />
  </div>
)

/** A `useMultiSelect` grid, live: hover shows the tick box, a click on it
 *  starts ticking, then a click anywhere on a page ticks it; shift-click ticks
 *  a run, arrows move focus (Shift+arrow ticks as it goes), Space ticks,
 *  Cmd/Ctrl+A ticks all, Escape unticks. The line below shows the state. */
export const Selecting: StoryFn = () => <SelectingGrid />

function SelectingGrid() {
  const pages = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"].map((id) =>
    page(id, id === "3" ? { pageCategory: "cover", isNew: true } : {}),
  )
  const [opened, setOpened] = useState<string | null>(null)
  const multi = useMultiSelect({ ids: pages.map((p) => p.id), onOpen: setOpened })
  return (
    <Flex direction="column" gap="3">
      <div style={grid} {...multi.containerProps} aria-label="Sider">
        {pages.map((p) => (
          <PageThumbnail
            key={p.id}
            page={p}
            onClick={noop}
            selection={{ item: multi.itemProps(p.id), checkbox: multi.checkboxProps(p.id), selecting: multi.selecting }}
          />
        ))}
      </div>
      <p data-testid="state">
        valgt: {[...multi.selected].join(",") || "ingen"} · åpnet: {opened ?? "ingen"}
      </p>
    </Flex>
  )
}

/** Pages still waiting for the worker: no image yet, dashed edge, "I kø" pill.
 *  A done page and one in progress sit next to them for contrast. */
export const Queued: StoryFn = () => (
  <div style={grid}>
    <PageThumbnail page={page("1")} onClick={noop} />
    <PageThumbnail page={page("2", { cleanStatus: "cleaning", activeStage: "extract" })} onClick={noop} />
    <PageThumbnail page={page("3", { cleanStatus: "queued", pageCategory: null })} onClick={noop} />
    <PageThumbnail page={page("4", { cleanStatus: "pending", pageCategory: null })} onClick={noop} />
  </div>
)
