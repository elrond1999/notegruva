import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex } from "@radix-ui/themes"
import { SplitSuggestionBanner } from "./split-suggestion-banner"

export default { title: "Split Suggestion Banner" } satisfies Meta

const noop = () => undefined

const twoPieces = [
  { title: "Loch Lomond", pageCount: 14 },
  { title: "Highland Cathedral", pageCount: 11 },
]

export const TwoPieces: StoryFn = () => (
  <SplitSuggestionBanner
    pieces={twoPieces}
    busy={false}
    disabledReason={null}
    error={null}
    onSplit={noop}
    onReview={noop}
    onDismiss={noop}
  />
)

export const ThreePiecesOneUntitled: StoryFn = () => (
  <SplitSuggestionBanner
    pieces={[...twoPieces, { title: "", pageCount: 4 }]}
    busy={false}
    disabledReason={null}
    error={null}
    onSplit={noop}
    onReview={noop}
    onDismiss={noop}
  />
)

/** Three editions of one song: the ordinary one stays, also when it is not the largest. */
export const Editions: StoryFn = () => (
  <SplitSuggestionBanner
    pieces={[
      { title: "Loch Lomond", pageCount: 25, edition: "ordinary" },
      { title: "Loch Lomond", pageCount: 30, edition: "flex" },
      { title: "Loch Lomond", pageCount: 24, edition: "third" },
    ]}
    busy={false}
    disabledReason={null}
    error={null}
    onSplit={noop}
    onReview={noop}
    onDismiss={noop}
  />
)

export const Splitting: StoryFn = () => (
  <SplitSuggestionBanner
    pieces={twoPieces}
    busy
    disabledReason={null}
    error={null}
    onSplit={noop}
    onReview={noop}
    onDismiss={noop}
  />
)

export const StillProcessing: StoryFn = () => (
  <SplitSuggestionBanner
    pieces={twoPieces}
    busy={false}
    disabledReason="Vent til notesettet er ferdig behandlet"
    error={null}
    onSplit={noop}
    onReview={noop}
    onDismiss={noop}
  />
)

export const Failed: StoryFn = () => (
  <SplitSuggestionBanner
    pieces={twoPieces}
    busy={false}
    disabledReason={null}
    error="Det er ikke lenger noe forslag om å dele opp notesettet"
    onSplit={noop}
    onReview={noop}
    onDismiss={noop}
  />
)

/** Under the detail page's header row, at the width the page gives it. */
export const InContext: StoryFn = () => (
  <Flex direction="column" gap="6" style={{ maxWidth: 1100 }}>
    <Flex align="center" justify="between" gap="3" wrap="wrap">
      <span className="editorial-eyebrow">← Notesett</span>
      <Button variant="solid" color="bronze" size="2" disabled>
        Last opp til Styreportalen
      </Button>
    </Flex>
    <SplitSuggestionBanner
      pieces={twoPieces}
      busy={false}
      disabledReason={null}
      error={null}
      onSplit={noop}
      onReview={noop}
      onDismiss={noop}
    />
  </Flex>
)
