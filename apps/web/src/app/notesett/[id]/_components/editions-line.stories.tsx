import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { EditionsLine } from "./editions-line"

export default { title: "Editions Line" } satisfies Meta

const noop = () => undefined
const flex = { id: "flex", title: "Loch Lomond (flex)", relation: "to" as const, settled: true }
const rest = { thisSetBusy: false, merging: null, error: null, onMergeBack: noop }

export const SplitOff: StoryFn = () => <EditionsLine editions={[flex]} {...rest} />

export const OnTheNewSet: StoryFn = () => (
  <EditionsLine editions={[{ id: "band", title: "Loch Lomond", relation: "from", settled: true }]} {...rest} />
)

export const StillProcessing: StoryFn = () => <EditionsLine editions={[{ ...flex, settled: false }]} {...rest} />

export const TwoAndAnError: StoryFn = () => (
  <EditionsLine
    editions={[flex, { ...flex, id: "third", title: "Loch Lomond" }]}
    {...rest}
    error="Kunne ikke slå sammen notesettene."
  />
)
