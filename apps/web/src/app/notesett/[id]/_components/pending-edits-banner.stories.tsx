import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { PendingEditsBanner } from "./pending-edits-banner"

export default { title: "Pending Edits Banner" } satisfies Meta

const noop = () => undefined

export const OnePage: StoryFn = () => <PendingEditsBanner count={1} busy={false} error={null} onReanalyze={noop} />

export const SeveralPages: StoryFn = () => <PendingEditsBanner count={7} busy={false} error={null} onReanalyze={noop} />

export const Starting: StoryFn = () => <PendingEditsBanner count={7} busy error={null} onReanalyze={noop} />

export const Failed: StoryFn = () => (
  <PendingEditsBanner count={7} busy={false} error="Noe gikk galt" onReanalyze={noop} />
)
