import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { PlanGate } from "./plan-gate"

export default {
  title: "Plan Gate",
} satisfies Meta

export const Sftp: StoryFn = () => <PlanGate channel="sftp" supportEmail="hei@notegruva.no" />

export const Email: StoryFn = () => <PlanGate channel="epost" supportEmail="hei@notegruva.no" />
