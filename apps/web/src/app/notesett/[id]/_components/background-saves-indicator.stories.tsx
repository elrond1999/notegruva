import type { ReactNode } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Box, Flex, Text } from "@radix-ui/themes"
import { BackgroundSavesIndicator } from "./background-saves-indicator"

export default { title: "Background Saves Indicator" } satisfies Meta

const noop = () => undefined

// As it sits on the set's page: on the title's eyebrow line, to the right.
function Frame({ children }: { children: ReactNode }) {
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

export const OneSave: StoryFn = () => (
  <Frame>
    <BackgroundSavesIndicator running={1} error={null} onDismiss={noop} />
  </Frame>
)

export const SeveralSaves: StoryFn = () => (
  <Frame>
    <BackgroundSavesIndicator running={3} error={null} onDismiss={noop} />
  </Frame>
)

export const Failed: StoryFn = () => (
  <Frame>
    <BackgroundSavesIndicator running={0} error="Kunne ikke flytte siden. Prøv igjen." onDismiss={noop} />
  </Frame>
)
