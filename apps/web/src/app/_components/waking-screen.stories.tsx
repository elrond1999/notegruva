import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { WakingScreen } from "./waking-screen"

export default {
  title: "Waking Screen",
} satisfies Meta

/** Greeting derived live from the current local clock, idle (not yet reconnecting). */
export const Default: StoryFn = () => <WakingScreen />

/** Pick any time-of-day greeting and toggle the reconnect line. */
export const Playground: StoryFn<{
  greeting: string
  connecting: boolean
}> = ({ greeting, connecting }) => (
  <WakingScreen greeting={greeting} connecting={connecting} />
)
Playground.args = {
  greeting: "God dag",
  connecting: false,
}
Playground.argTypes = {
  greeting: {
    options: [
      "God morgen",
      "God formiddag",
      "God dag",
      "God kveld",
      "God natt",
    ],
    control: { type: "select" },
  },
  connecting: { control: { type: "boolean" } },
}

export const Morning: StoryFn = () => <WakingScreen greeting="God morgen" />
export const Forenoon: StoryFn = () => <WakingScreen greeting="God formiddag" />
export const Day: StoryFn = () => <WakingScreen greeting="God dag" />
export const Evening: StoryFn = () => <WakingScreen greeting="God kveld" />
export const Night: StoryFn = () => <WakingScreen greeting="God natt" />

/** After a poll fails to reach the server, the reconnect line appears. */
export const Connecting: StoryFn = () => (
  <WakingScreen greeting="God kveld" connecting />
)
