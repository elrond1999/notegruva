import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex, Text } from "@radix-ui/themes"
import { RescanControl } from "./rescan-control"

export default { title: "Rescan Control" } satisfies Meta

const noop = () => undefined

/** The control as it sits in a voice card's header. */
function Card({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Flex
      direction="column"
      gap="1"
      p="2"
      style={{ width: 220, border: "1px solid var(--gray-a5)", borderRadius: "var(--radius-2)" }}
    >
      <Flex align="center" justify="between" gap="2">
        <Text size="2" weight="medium">
          {label}
        </Text>
      </Flex>
      {children}
    </Flex>
  )
}

export const States: StoryFn = () => (
  <Flex gap="3" wrap="wrap" p="4">
    <Card label="Horn 1 (F)">
      <RescanControl pageCount={2} flaggedPositions={[]} pending={false} onChange={noop} />
    </Card>
    <Card label="Horn 2 (F)">
      <RescanControl pageCount={3} flaggedPositions={[2]} pending={false} onChange={noop} />
    </Card>
    <Card label="Trompet 1 (B♭)">
      <RescanControl pageCount={3} flaggedPositions={[1, 3]} pending={false} onChange={noop} />
    </Card>
    <Card label="Tuba">
      <RescanControl pageCount={2} flaggedPositions={[1, 2]} pending={false} onChange={noop} />
    </Card>
    <Card label="Pauker">
      <RescanControl pageCount={1} flaggedPositions={[1]} pending={true} onChange={noop} />
    </Card>
  </Flex>
)
