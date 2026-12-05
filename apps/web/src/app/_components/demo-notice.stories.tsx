import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { DemoNotice } from "./demo-notice"

export default {
  title: "Demo Notice",
} satisfies Meta

export const Fresh: StoryFn = () => <DemoNotice used={0} limit={3} supportEmail="hei@notegruva.no" />

export const AlmostFull: StoryFn = () => (
  <DemoNotice used={2} limit={3} supportEmail="hei@notegruva.no" />
)

/** A drop that started with room left can end above the limit. */
export const UsedUp: StoryFn = () => <DemoNotice used={5} limit={3} supportEmail="hei@notegruva.no" />
