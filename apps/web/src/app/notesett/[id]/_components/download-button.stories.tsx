import type { Meta, StoryObj } from "@storybook/nextjs-vite"
import { DownloadButton } from "./download-button"

export default {
  title: "Note set download",
  component: DownloadButton,
  args: { noteSetId: "demo-download" },
} satisfies Meta<typeof DownloadButton>

export const Parts: StoryObj<typeof DownloadButton> = {}
