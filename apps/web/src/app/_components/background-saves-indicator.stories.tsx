import type { ReactNode } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Box, Flex, Text } from "@radix-ui/themes"
import { BackgroundSavesIndicator } from "./background-saves-indicator"
import type { SaveStatus } from "./save-queue"

export default { title: "Background Saves Indicator" } satisfies Meta

const noop = () => undefined
const saving = (running: number, retrying = false): SaveStatus => ({ running, retrying, error: null })
const failed: SaveStatus = {
  running: 0,
  retrying: false,
  error: {
    text: "Kunne ikke flytte siden.",
    view: "set:loch",
    about: { label: "Loch Lomond", href: "/notesett/loch" },
  },
}

// As it sits on the set's page: on the title's eyebrow line, to the right.
function OnSet({ children }: { children: ReactNode }) {
  return (
    <Box p="4" style={{ width: 520, position: "relative" }}>
      <Flex justify="between" align="center">
        <span className="editorial-eyebrow">Tittel</span>
        {children}
      </Flex>
      <Text size="7" weight="bold">
        Loch Lomond
      </Text>
    </Box>
  )
}

// As it sits on every other page (save-queue-host.tsx).
function InTopBar({ children }: { children: ReactNode }) {
  return (
    <div className="page-shell">
      <header className="top-bar">
        <span className="brand-mark">Notegruva</span>
        <Flex align="center" gap="3" style={{ marginLeft: "auto" }}>
          <div className="top-bar-saves">{children}</div>
          <Text size="2">Filer 14</Text>
        </Flex>
      </header>
      <Box p="6">
        <Text size="2" color="gray">
          Siden under
        </Text>
      </Box>
    </div>
  )
}

export const OneSave: StoryFn = () => (
  <OnSet>
    <BackgroundSavesIndicator status={saving(1)} onDismiss={noop} />
  </OnSet>
)

export const SeveralSaves: StoryFn = () => (
  <OnSet>
    <BackgroundSavesIndicator status={saving(3)} onDismiss={noop} />
  </OnSet>
)

export const TryingAgain: StoryFn = () => (
  <OnSet>
    <BackgroundSavesIndicator status={saving(3, true)} onDismiss={noop} />
  </OnSet>
)

export const Failed: StoryFn = () => (
  <OnSet>
    <BackgroundSavesIndicator status={failed} view="set:loch" onDismiss={noop} />
  </OnSet>
)

export const TopBarSaving: StoryFn = () => (
  <InTopBar>
    <BackgroundSavesIndicator status={saving(3)} onDismiss={noop} />
  </InTopBar>
)

export const TopBarFailedOnAnotherSet: StoryFn = () => (
  <InTopBar>
    <BackgroundSavesIndicator status={failed} onDismiss={noop} />
  </InTopBar>
)
