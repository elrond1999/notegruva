"use client"

import { Button, Dialog, Flex, Text, TextArea } from "@radix-ui/themes"
import { FEEDBACK_MAX_LENGTH } from "@/lib/note-set-feedback-limit"

export interface FeedbackDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  message: string
  onMessageChange: (message: string) => void
  pending: boolean
  error: string | null
  /** True once the mail went out; the dialog then says thanks. */
  sent: boolean
  onSubmit: () => void
}

/**
 * "Gi tilbakemelding" in the set's action bar: a button and the dialog it
 * opens (docs/use-cases.md, UC-9). Presentational, so the states can be
 * storied; `FeedbackButton` holds the state and calls the server action.
 */
export function FeedbackDialog({
  open,
  onOpenChange,
  message,
  onMessageChange,
  pending,
  error,
  sent,
  onSubmit,
}: FeedbackDialogProps) {
  const empty = message.trim().length === 0
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger>
        <Button size="2" variant="soft" color="gray" title="Si fra til Notegruva om dette notesettet">
          Gi tilbakemelding
        </Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="480px">
        <Dialog.Title>Tilbakemelding på notesettet</Dialog.Title>
        {sent ? (
          <>
            <Dialog.Description size="2" mb="4">
              Takk! Tilbakemeldingen er sendt til Notegruva. Vi svarer på e-post hvis vi lurer på
              noe.
            </Dialog.Description>
            <Flex justify="end">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  Lukk
                </Button>
              </Dialog.Close>
            </Flex>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!empty) onSubmit()
            }}
          >
            <Dialog.Description size="2" color="gray" mb="3">
              Fortell hva som er feil eller kunne vært bedre, for eksempel en stemme som er lest
              feil eller en side som mangler. Meldingen går til Notegruva, med en lenke til
              notesettet.
            </Dialog.Description>
            <TextArea
              aria-label="Tilbakemelding"
              placeholder="Skriv her …"
              rows={6}
              value={message}
              maxLength={FEEDBACK_MAX_LENGTH}
              disabled={pending}
              onChange={(event) => onMessageChange(event.target.value)}
              autoFocus
            />
            {error && (
              <Text as="p" size="2" color="red" mt="2">
                {error}
              </Text>
            )}
            <Flex gap="3" mt="4" justify="end">
              <Dialog.Close>
                <Button type="button" variant="soft" color="gray" disabled={pending}>
                  Avbryt
                </Button>
              </Dialog.Close>
              <Button type="submit" color="bronze" loading={pending} disabled={empty}>
                Send
              </Button>
            </Flex>
          </form>
        )}
      </Dialog.Content>
    </Dialog.Root>
  )
}
