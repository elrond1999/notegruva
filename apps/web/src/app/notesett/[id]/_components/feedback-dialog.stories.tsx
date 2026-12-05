import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { useState } from "react"
import { FeedbackDialog, type FeedbackDialogProps } from "./feedback-dialog"

export default { title: "Feedback Dialog" } satisfies Meta

const noop = () => {}

function Open(props: Partial<FeedbackDialogProps>) {
  const [message, setMessage] = useState(props.message ?? "")
  return (
    <FeedbackDialog
      open
      onOpenChange={noop}
      message={message}
      onMessageChange={setMessage}
      pending={false}
      error={null}
      sent={false}
      onSubmit={noop}
      {...props}
    />
  )
}

export const Closed: StoryFn = () => (
  <FeedbackDialog
    open={false}
    onOpenChange={noop}
    message=""
    onMessageChange={noop}
    pending={false}
    error={null}
    sent={false}
    onSubmit={noop}
  />
)

export const Empty: StoryFn = () => <Open />

export const Written: StoryFn = () => (
  <Open message={"Klarinett 2 ble lest som Klarinett 3.\nSide 4 i Tuba mangler."} />
)

export const Sending: StoryFn = () => <Open message="Klarinett 2 ble lest som Klarinett 3." pending />

export const Failed: StoryFn = () => (
  <Open
    message="Klarinett 2 ble lest som Klarinett 3."
    error="Tilbakemeldingen ble ikke sendt. Prøv igjen om litt."
  />
)

export const Sent: StoryFn = () => <Open sent />
