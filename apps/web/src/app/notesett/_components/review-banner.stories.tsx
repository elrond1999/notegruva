import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex } from "@radix-ui/themes"
import { ReviewBanner } from "./review-banner"

export default { title: "Review Banner" } satisfies Meta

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
  <ReviewBanner reason="no-title" fileCount={3} actions={<FakeActions />} />
)

export const Ambiguous: StoryFn = () => (
  <ReviewBanner reason="ambiguous" fileCount={1} actions={<FakeActions />} />
)

export const StillProcessing: StoryFn = () => (
  <ReviewBanner reason="no-title" fileCount={12} actions={<FakeActions disabled />} />
)

/** Above the detail page's header row, at the width the page gives it. */
export const InContext: StoryFn = () => (
  <Flex direction="column" gap="6" style={{ maxWidth: 1100 }}>
    <ReviewBanner reason="ambiguous" fileCount={12} actions={<FakeActions />} />
    <Flex align="center" justify="between" gap="3" wrap="wrap">
      <span className="editorial-eyebrow">← Notesett</span>
      <Button variant="solid" color="bronze" size="2" disabled>
        Last opp til Styreportalen
      </Button>
    </Flex>
  </Flex>
)

/** One likely set: named with a link, and moved there in one click. */
export const Similar: StoryFn = () => (
  <ReviewBanner
    reason="similar"
    fileCount={17}
    candidates={[{ id: "f", title: "Frozen", arranger: ["Paul Murtha"] }]}
    actions={<FakeActions candidate="Frozen" />}
  />
)
