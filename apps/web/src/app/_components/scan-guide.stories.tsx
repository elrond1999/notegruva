import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { ScanGuide } from "./scan-guide"

export default {
  title: "Scan Guide",
} satisfies Meta

/** On the home page, under "Ingen notesett ennå". */
export const WithTitle: StoryFn = () => <ScanGuide title="Slik skanner du noter" />

/** Under Innstillinger → Skanning, where the page title names it. */
export const InSettings: StoryFn = () => <ScanGuide />
