import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { UploadButton } from "./upload-button"

export default { title: "Upload Button" } satisfies Meta

const base = {
  label: "Last opp til Styreportalen",
  disabled: false,
  onStart: (pages: string) => console.log("start", pages),
}

/** The button sends approved voices; the arrow opens "Last opp alle stemmer". */
export const Default: StoryFn = () => (
  <UploadButton {...base} allNote="34 av 44 sider er godkjent" />
)

/** No page is approved: only the menu can upload. */
export const NothingApproved: StoryFn = () => (
  <UploadButton
    {...base}
    approvedDisabledReason="Ingen sider er godkjent ennå."
    allNote="3 av 44 sider er godkjent"
  />
)

/** The upload cannot run at all (e.g. a review question is open). */
export const Disabled: StoryFn = () => (
  <UploadButton {...base} disabled title="Avgjør først hvor sidene hører hjemme" />
)
