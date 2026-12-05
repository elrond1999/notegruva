"use client"

import { Button } from "@radix-ui/themes"
import Link from "next/link"
import { useTransition } from "react"
import { closeBatchNow } from "../actions"
import { DeleteNoteSetButton } from "./delete-note-set-button"
import { NoteSetRowView, type NoteSetRowViewProps } from "./note-set-row-view"
import { SelectionCheckbox, useSetSelection } from "./set-selection"

type NoteSetRowProps = Omit<NoteSetRowViewProps, "checkbox" | "controls" | "rowAction" | "LinkComponent" | "selected">

/**
 * A note set on the home page list: the presentational row
 * (note-set-row-view.tsx, storyable) with Next's link, the tick box, the
 * delete button and "Sorter nå" on a batch that is still arriving. Like the
 * card, a set the Styreportalen sync holds gets no controls (lib/sync-lock.ts).
 */
export function NoteSetRow(props: NoteSetRowProps) {
  const [sorting, startSorting] = useTransition()
  const { id, staging, status } = props
  const selection = useSetSelection()
  const locked = status === "syncing"

  return (
    <NoteSetRowView
      {...props}
      selected={selection?.selected.has(id) ?? false}
      LinkComponent={Link}
      checkbox={!locked && !staging ? <SelectionCheckbox id={id} /> : undefined}
      controls={locked ? undefined : <DeleteNoteSetButton id={id} />}
      rowAction={
        staging?.status === "open" ? (
          <Button
            size="1"
            variant="soft"
            loading={sorting}
            title="Ikke vent på at skanningen går stille: sorter det som har kommet, nå"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              startSorting(() => closeBatchNow(staging.batchId))
            }}
          >
            Sorter nå
          </Button>
        ) : undefined
      }
    />
  )
}
