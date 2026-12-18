import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex } from "@radix-ui/themes"
import { StatusLine } from "./status-line"
import { processingStep, type ProcessingStep } from "@/lib/note-set-status"

function step(pipelineStatus: string): ProcessingStep {
  const found = processingStep(pipelineStatus)
  if (!found) throw new Error(pipelineStatus)
  return found
}

export default { title: "Status Line" } satisfies Meta

/** The pages are read: the first half of the bar fills page by page. */
export const Processing: StoryFn = () => (
  <StatusLine
    status="processing"
    detail="Leser sidene"
    progress={{ step: step("file_processing"), pages: { done: 34, total: 36 } }}
  />
)

/** A later step: the parts before it are full, its own part pulses. */
export const ProcessingVoices: StoryFn = () => (
  <StatusLine
    status="processing"
    detail="Finner stemmene"
    progress={{ step: step("analyzing"), pages: { done: 36, total: 36 } }}
  />
)

/** The run stopped: the badge and how to try again, said once. */
export const Failed: StoryFn = () => <StatusLine status="failed" detail={null} />

export const MissingVoices: StoryFn = () => (
  <StatusLine status="missing_voices" detail="mangler Tuba, Horn 2" />
)

export const ShortVoices: StoryFn = () => (
  <StatusLine status="missing_voices" detail="2 stemmer kan mangle sider" />
)

export const Complete: StoryFn = () => (
  <StatusLine status="in_review" detail="14 av 14 stemmer" />
)

/** In review, and five pages got no voice: a warning beside the status. */
export const UnplacedPages: StoryFn = () => (
  <StatusLine
    status="in_review"
    detail="22 av 22 stemmer"
    warning="5 ukategorisert"
  />
)

/** Every page has a verdict; the warning next to the rescan note. */
export const UnplacedPagesReviewed: StoryFn = () => (
  <StatusLine
    status="reviewed"
    detail={null}
    warning="1 ukategorisert"
    rescan={["Horn 2"]}
  />
)

export const NoOverview: StoryFn = () => (
  <StatusLine
    status="in_review"
    detail={null}
  />
)

export const Reviewed: StoryFn = () => (
  <StatusLine
    status="reviewed"
    detail={null}
  />
)

export const SyncFailed: StoryFn = () => (
  <StatusLine
    status="reviewed"
    detail="forrige opplasting feilet"
  />
)

const published = {
  url: "https://drift.styreportalen.no/notearchive/noteset/abc",
  at: "2026-10-27T14:19:34Z",
}

export const Synced: StoryFn = () => (
  <StatusLine
    status="synced"
    detail={null}
    published={published}
  />
)

/** Published once, then new pages arrived and got their verdicts. */
export const ChangedSincePublished: StoryFn = () => (
  <StatusLine
    status="reviewed"
    detail={null}
    published={published}
  />
)

/** Every stage stacked, to check the badges read as one family. */
export const InContext: StoryFn = () => (
  <Flex direction="column" gap="3">
    <StatusLine status="collecting" detail={null} />
    <StatusLine
      status="processing"
      detail="Ser etter like sider"
      progress={{ step: step("deduping"), pages: null }}
    />
    <StatusLine status="failed" detail={null} />
    <StatusLine status="missing_voices" detail="mangler Tuba" />
    <StatusLine status="in_review" detail="14 av 14 stemmer" />
    <StatusLine
      status="reviewed"
      detail={null}
    />
    <StatusLine status="syncing" detail={null} />
    <StatusLine
      status="synced"
      detail={null}
      published={published}
    />
  </Flex>
)
