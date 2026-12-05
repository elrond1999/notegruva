"use client"

import { errorMessage } from "@/lib/error-message"
import { useState, useTransition } from "react"
import { Button, Flex, Text } from "@radix-ui/themes"
import { keepAsNewNoteSet, moveIntoNoteSet } from "@/app/actions"
import { NoteSetPicker, type PickableSet } from "./note-set-picker"
import { reviewCandidates } from "./note-set-picker-model"

export type { PickableSet }

/**
 * The two decisions for a set in "Trenger tilsyn": keep it as a note set of
 * its own, or move its pages into the set they belong to. With one likely
 * set, "Hører til «X»" moves them there in one click; the picker ("Annet…")
 * lists the likely matches first, then every set, filtered as the director
 * types.
 */
export function ReviewActions({
  id,
  candidateIds,
  sets,
  disabled,
  onKept,
  onMoved,
}: {
  id: string
  candidateIds: string[]
  sets: PickableSet[]
  disabled: boolean
  /** After "Behold": the home page re-renders itself; the set's own page refreshes. */
  onKept?: () => void
  /** After "Hører til…": the set is gone, its pages live in `targetId` now. */
  onMoved?: (targetId: string) => void
}) {
  const [pending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const candidates = reviewCandidates(sets, candidateIds).filter((s) => s.id !== id)
  const only = candidates.length === 1 ? candidates[0] : null

  const moveTo = async (targetId: string) => {
    const { targetId: movedTo } = await moveIntoNoteSet(id, targetId)
    onMoved?.(movedTo)
  }

  const moveToOnly = async () => {
    if (!only) return
    setMoving(true)
    try {
      await moveTo(only.id)
      setError(null)
    } catch (err) {
      setError(errorMessage(err, "Noe gikk galt"))
    } finally {
      setMoving(false)
    }
  }

  const keep = () =>
    startTransition(async () => {
      try {
        await keepAsNewNoteSet(id)
        setError(null)
        onKept?.()
      } catch (err) {
        setError(errorMessage(err, "Noe gikk galt"))
      }
    })

  return (
    <Flex direction="column" gap="2" align="end">
      <Flex gap="2" wrap="wrap" justify="end">
        {only && (
          <Button
            size="1"
            variant="solid"
            disabled={disabled || pending}
            loading={moving}
            onClick={moveToOnly}
            style={{ maxWidth: 280 }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Hører til «{only.title?.trim() || "Uten tittel"}»
            </span>
          </Button>
        )}
        <Button size="1" variant="soft" disabled={disabled || moving} loading={pending} onClick={keep}>
          Behold som nytt notesett
        </Button>
        <Button size="1" variant="soft" color="gray" disabled={disabled || moving} onClick={() => setOpen(true)}>
          {only ? "Annet notesett…" : "Hører til…"}
        </Button>
        <NoteSetPicker
          open={open}
          onOpenChange={setOpen}
          title="Hvilket notesett hører sidene til?"
          description="Sidene flyttes dit, og notesettet blir analysert på nytt."
          sets={sets}
          excludeId={id}
          candidateIds={candidateIds}
          onPick={(set) => moveTo(set.id)}
        />
      </Flex>
      {error && (
        <Text size="1" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}
