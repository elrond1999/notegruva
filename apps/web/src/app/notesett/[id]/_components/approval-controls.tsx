"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button, Text } from "@radix-ui/themes"
import { approveNoteSet, unapproveNoteSet, type NoteSetApproval } from "../actions"
import { errorMessage } from "@/lib/error-message"
import type { NoteSetStatus } from "@/lib/note-set-status"

interface ApprovalControlsProps {
  noteSetId: string
  status: NoteSetStatus
  /** Whether a current sign-off exists (lib/note-set-status.ts). */
  approved: boolean
  /** Why approving is not possible right now, or null when it is. */
  disabledReason: string | null
  onChange: (approval: NoteSetApproval | null) => void
}

/**
 * "Godkjenn" / "Fjern godkjenning" in the set's action bar: the human
 * sign-off between review and sync (docs/use-cases.md, *Workflow* → *5*).
 * Shown once the pipeline has something to approve, hidden while the set is
 * still collecting or processing, or already published.
 */
export function ApprovalControls({
  noteSetId,
  status,
  approved,
  disabledReason,
  onChange,
}: ApprovalControlsProps) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const run = (work: () => Promise<void>) =>
    startTransition(async () => {
      try {
        await work()
        setError(null)
        router.refresh()
      } catch (err) {
        setError(errorMessage(err, "Noe gikk galt"))
      }
    })

  if (approved && status === "approved") {
    return (
      <Button
        size="2"
        variant="ghost"
        color="gray"
        loading={pending}
        title="Ta notesettet tilbake til gjennomgang"
        onClick={() =>
          run(async () => {
            await unapproveNoteSet(noteSetId)
            onChange(null)
          })
        }
      >
        Fjern godkjenning
      </Button>
    )
  }

  if (status !== "missing_voices" && status !== "voices_complete") return null

  return (
    <>
      <Button
        size="2"
        variant="soft"
        color="green"
        loading={pending}
        disabled={disabledReason !== null}
        title={
          disabledReason ??
          "Du har sett over sidene og stemmene: notesettet kan lastes opp til Styreportalen"
        }
        onClick={() =>
          run(async () => {
            onChange(await approveNoteSet(noteSetId))
          })
        }
      >
        Godkjenn
      </Button>
      {error && (
        <Text size="1" color="red">
          {error}
        </Text>
      )}
    </>
  )
}
