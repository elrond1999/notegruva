import { useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex, IconButton } from "@radix-ui/themes"
import { TopBarBrand } from "./top-bar-brand"
import { GearIcon } from "./gear-icon"
import { FilesNavLinkView } from "./files-nav-link-view"
import { HeaderStatsView } from "./header-stats-view"
import { headerFacts, type HeaderStats } from "./header-stats-model"
import { useRotatingIndex } from "./use-rotating-index"
import { ActivityPillView } from "./activity-pill-view"
import { NO_ACTIVITY } from "./activity-model"

export default { title: "Header Stats" } satisfies Meta

interface TopBarProps {
  stats: HeaderStats
  /** Show this fact and stand still; left out, the facts turn. */
  fixed?: number
  startOpen?: boolean
  /** Turn faster than the app does, to watch the change. */
  everyMs?: number
  /** Pages waiting, shown on "Filer". */
  unsorted?: number
  /** Show the activity pill too, as the bar does while something runs. */
  busy?: boolean
}

/** The fact in a copy of the top bar, to judge how it sits beside the brand. */
function TopBar({ stats, fixed, startOpen = false, everyMs = 2000, unsorted = 0, busy = false }: TopBarProps) {
  const [open, setOpen] = useState(startOpen)
  const [held, setHeld] = useState(false)
  const facts = headerFacts(stats)
  const turning = useRotatingIndex(facts.length, fixed === undefined && !open && !held, everyMs)
  return (
    <header className="top-bar">
      <TopBarBrand />
      <HeaderStatsView
        facts={facts}
        index={fixed ?? turning}
        open={open}
        onOpenChange={setOpen}
        onHoldChange={setHeld}
      />
      <Flex align="center" gap="3" style={{ marginLeft: "auto" }}>
        {busy && (
          <ActivityPillView
            pill={{ kind: "intake", label: "Skriveren sender: 14 filer", count: 14 }}
            activity={NO_ACTIVITY}
            open={false}
            onOpenChange={() => undefined}
            canCancel={false}
            onCancel={() => undefined}
            onConfirm={() => undefined}
            onStopRun={() => undefined}
          />
        )}
        <FilesNavLinkView unsorted={unsorted} />
        <IconButton size="1" variant="soft" color="gray" aria-label="Innstillinger">
          <GearIcon />
        </IconButton>
      </Flex>
    </header>
  )
}

const BAND: HeaderStats = { published: 42, pages: 1432 }

export const Published: StoryFn = () => <TopBar stats={BAND} fixed={0} />
export const Pages: StoryFn = () => <TopBar stats={BAND} fixed={1} />
export const Saved: StoryFn = () => <TopBar stats={BAND} fixed={2} />
export const Weight: StoryFn = () => <TopBar stats={BAND} fixed={3} />
export const Stack: StoryFn = () => <TopBar stats={BAND} fixed={4} />
export const Length: StoryFn = () => <TopBar stats={BAND} fixed={5} />
/** The facts turning, faster than in the app. Hover the fact to hold it. */
export const Turning: StoryFn = () => <TopBar stats={BAND} />
/** The overview a click opens. */
export const Overview: StoryFn = () => (
  <div style={{ minHeight: 500 }}>
    <TopBar stats={BAND} fixed={0} startOpen />
  </div>
)
/** A big archive: long numbers and the larger units. */
export const BigArchive: StoryFn = () => (
  <div style={{ minHeight: 500 }}>
    <TopBar stats={{ published: 1342, pages: 48_210 }} fixed={0} startOpen />
  </div>
)
/** Pages scanned but nothing published yet: the published fact is left out. */
export const NothingPublished: StoryFn = () => <TopBar stats={{ published: 0, pages: 36 }} fixed={0} />
/** Shoot at phone width: the note, the stats icon and every fixed button. */
export const FullBar: StoryFn = () => <TopBar stats={BAND} fixed={1} unsorted={12} busy />
