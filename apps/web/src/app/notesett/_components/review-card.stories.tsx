import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex, Text } from "@radix-ui/themes"
import { ReviewCard } from "./review-card"

export default { title: "Review Card" } satisfies Meta

/** Stand-in for ReviewActions, which imports server actions. */
function FakeActions({ disabled = false, candidate }: { disabled?: boolean; candidate?: string }) {
  return (
    <Flex gap="2" wrap="wrap" justify="end">
      {candidate && (
        <Button size="1" variant="solid" disabled={disabled}>
          Hører til «{candidate}»
        </Button>
      )}
      <Button size="1" variant="soft" disabled={disabled}>
        Behold som nytt notesett
      </Button>
      <Button size="1" variant="soft" color="gray" disabled={disabled}>
        {candidate ? "Annet notesett…" : "Hører til…"}
      </Button>
    </Flex>
  )
}

export const NoTitle: StoryFn = () => (
  <ReviewCard id="a" title={null} reason="no-title" fileCount={3} previewFileId={null} processing={false} actions={<FakeActions />} />
)

export const Ambiguous: StoryFn = () => (
  <ReviewCard id="b" title="Loch Lomond" reason="ambiguous" fileCount={12} previewFileId={null} processing={false} actions={<FakeActions />} />
)

export const StillProcessing: StoryFn = () => (
  <ReviewCard id="c" title={null} reason="no-title" fileCount={1} previewFileId={null} processing actions={<FakeActions disabled />} />
)

/** The home page's "Trenger tilsyn" section as it sits above the grid. */
export const InContext: StoryFn = () => (
  <Flex direction="column" gap="3" style={{ maxWidth: 960 }}>
    <Flex align="baseline" gap="3">
      <span className="editorial-eyebrow">Trenger tilsyn</span>
      <Text size="2" color="gray">
        Notegruva var usikker på hvor disse sidene hører hjemme
      </Text>
    </Flex>
    <ReviewCard id="b" title="Loch Lomond" reason="ambiguous" fileCount={12} previewFileId={null} processing={false} actions={<FakeActions />} />
    <ReviewCard id="a" title="Et veldig langt tittelforslag som ikke får plass på én linje i kortet" reason="no-title" fileCount={1} previewFileId={null} processing={false} actions={<FakeActions />} />
    <ReviewCard id="c" title={null} reason="no-title" fileCount={2} previewFileId={null} processing actions={<FakeActions disabled />} />
  </Flex>
)

const frozen = { id: "f", title: "Frozen", arranger: ["Paul Murtha"] }

/** One likely set: named with a link, and moved there in one click. */
export const Similar: StoryFn = () => (
  <ReviewCard
    id="d"
    title="Highlights from FROZEN"
    reason="similar"
    fileCount={17}
    previewFileId={null}
    processing={false}
    candidates={[frozen]}
    actions={<FakeActions candidate="Frozen" />}
  />
)

/** Several likely sets: each is named, the picker decides. */
export const AmbiguousNamed: StoryFn = () => (
  <ReviewCard
    id="e"
    title="Loch Lomond"
    reason="ambiguous"
    fileCount={12}
    previewFileId={null}
    processing={false}
    candidates={[
      { id: "l1", title: "Loch Lomond", arranger: ["Frank Ticheli"] },
      { id: "l2", title: "Loch Lomond", arranger: null },
    ]}
    actions={<FakeActions />}
  />
)
