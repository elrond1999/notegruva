"use client"

import { errorMessage } from "@/lib/error-message"
import { useState, useTransition } from "react"
import { sendFeedback } from "../actions"
import { FeedbackDialog } from "./feedback-dialog"

/** State and server call for {@link FeedbackDialog}. */
export function FeedbackButton({ noteSetId }: { noteSetId: string }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [pending, startTransition] = useTransition()

  const handleOpenChange = (next: boolean) => {
    if (pending) return
    setOpen(next)
    // A sent message starts over next time; an unsent one is kept.
    if (!next && sent) {
      setMessage("")
      setSent(false)
    }
    if (!next) setError(null)
  }

  const handleSubmit = () =>
    startTransition(async () => {
      try {
        await sendFeedback(noteSetId, message)
        setError(null)
        setSent(true)
      } catch (err) {
        setError(errorMessage(err, "Noe gikk galt"))
      }
    })

  return (
    <FeedbackDialog
      open={open}
      onOpenChange={handleOpenChange}
      message={message}
      onMessageChange={setMessage}
      pending={pending}
      error={error}
      sent={sent}
      onSubmit={handleSubmit}
    />
  )
}
