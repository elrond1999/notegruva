import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { UnsortedSuggestionBanner } from "./unsorted-suggestion-banner"

export default { title: "Unsorted Suggestion Banner" } satisfies Meta

// Storybook answers /api/files/<id>/image with a fake sheet (.storybook/main.ts).
const pages = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: `side-${i + 1}.png`,
    status: "done" as const,
    updatedAt: null,
    hasOriginal: false,
    duplicateIds: [],
  }))

const props = {
  seeHref: "/filer?fane=usorterte#forslag",
  busy: false,
  error: null,
  onAccept: () => undefined,
  onDismiss: () => undefined,
}

/** The Frozen set once it exists: twelve sheets from the printer session
 *  of 2026-11-16 read its title. Six show, the rest are counted. */
export const ByTitle: StoryFn = () => (
  <UnsortedSuggestionBanner {...props} pages={pages(12)} reason="samme tittel «HIGHLIGHTS FROM FROZEN»" />
)

export const OnePageByCatalog: StoryFn = () => (
  <UnsortedSuggestionBanner {...props} pages={pages(1)} reason="samme katalognummer EMR40049" />
)

export const Busy: StoryFn = () => (
  <UnsortedSuggestionBanner {...props} busy pages={pages(3)} reason="samme tittel «Loch Lomond»" />
)

export const Refused: StoryFn = () => (
  <UnsortedSuggestionBanner
    {...props}
    pages={pages(3)}
    reason="samme tittel «Loch Lomond»"
    error="Notesettet lastes opp til Styreportalen. Vent til opplastingen er ferdig, eller avbryt den."
  />
)
