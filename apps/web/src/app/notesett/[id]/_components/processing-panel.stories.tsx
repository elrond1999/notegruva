import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import {
  FileProcessingPanel,
  PHASE2_STEPS,
  StageProcessingPanel,
} from "./processing-panel"

export default {
  title: "Processing Panel",
} satisfies Meta

export const FileProcessing: StoryFn<{ done: number; total: number }> = ({
  done,
  total,
}) => <FileProcessingPanel donePages={done} totalPages={total} />
FileProcessing.args = { done: 18, total: 75 }
FileProcessing.argTypes = {
  done: { control: { type: "range", min: 0, max: 200, step: 1 } },
  total: { control: { type: "range", min: 1, max: 200, step: 1 } },
}

/** The very first poll after upload: pages exist but none have finished. */
export const FileProcessingJustStarted: StoryFn = () => (
  <FileProcessingPanel donePages={0} totalPages={75} />
)

/** Before any page row lands there is no denominator, so the bar is omitted. */
export const FileProcessingNoPagesYet: StoryFn = () => (
  <FileProcessingPanel donePages={0} totalPages={0} />
)

export const Stage: StoryFn<{ step: number }> = ({ step }) => (
  <StageProcessingPanel stepIndex={step} />
)
Stage.args = { step: 1 }
Stage.argTypes = {
  step: {
    control: { type: "range", min: 0, max: PHASE2_STEPS.length - 1, step: 1 },
  },
}
