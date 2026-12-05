import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { PageSelectionBar } from "./page-selection-bar"

export default { title: "Page Selection Bar" } satisfies Meta

const noop = () => {}

export const PagesTicked: StoryFn = () => (
  <PageSelectionBar
    count={3}
    busy={false}
    disabledReason={null}
    error={null}
    onMoveToNew={noop}
    onMoveToExisting={noop}
    onMoveToStaging={noop}
    onCancel={noop}
  />
)

export const Moving: StoryFn = () => (
  <PageSelectionBar
    count={3}
    busy
    disabledReason={null}
    error={null}
    onMoveToNew={noop}
    onMoveToExisting={noop}
    onMoveToStaging={noop}
    onCancel={noop}
  />
)

export const SetBusy: StoryFn = () => (
  <PageSelectionBar
    count={2}
    busy={false}
    disabledReason="Vent til notesettet er ferdig behandlet"
    error={null}
    onMoveToNew={noop}
    onMoveToExisting={noop}
    onMoveToStaging={noop}
    onCancel={noop}
  />
)

export const Failed: StoryFn = () => (
  <PageSelectionBar
    count={12}
    busy={false}
    disabledReason={null}
    error="Velg færre sider. Hele notesettet flyttes med «Hører til…» eller «Slå sammen»."
    onMoveToNew={noop}
    onMoveToExisting={noop}
    onMoveToStaging={noop}
    onCancel={noop}
  />
)
