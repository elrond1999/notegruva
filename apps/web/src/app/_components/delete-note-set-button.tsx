"use client"

import { IconButton } from "@radix-ui/themes"
import { useState } from "react"
import { deleteNoteSet } from "../actions"
import { afterSaves } from "./use-save-queue"

/** The trash button on a home page card or row. It sits inside the set's
 *  link area, so it stops the click from navigating. */
export function DeleteNoteSetButton({ id }: { id: string }) {
  const [deleting, setDeleting] = useState(false)
  return (
    <IconButton
      size="1"
      variant="soft"
      color="gray"
      highContrast
      disabled={deleting}
      aria-label="Slett notesett"
      onClick={async (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!confirm("Slett dette notesettet?")) return
        setDeleting(true)
        await afterSaves(() => deleteNoteSet(id))
      }}
    >
      <svg width="14" height="14" viewBox="0 0 15 15" fill="none">
        <path
          d="M5.5 1C5.22386 1 5 1.22386 5 1.5C5 1.77614 5.22386 2 5.5 2H9.5C9.77614 2 10 1.77614 10 1.5C10 1.22386 9.77614 1 9.5 1H5.5ZM3 3.5C3 3.22386 3.22386 3 3.5 3H5H10H11.5C11.7761 3 12 3.22386 12 3.5C12 3.77614 11.7761 4 11.5 4H11V12C11 12.5523 10.5523 13 10 13H5C4.44772 13 4 12.5523 4 12V4H3.5C3.22386 4 3 3.77614 3 3.5ZM5 4H10V12H5V4Z"
          fill="currentColor"
          fillRule="evenodd"
          clipRule="evenodd"
        />
      </svg>
    </IconButton>
  )
}
