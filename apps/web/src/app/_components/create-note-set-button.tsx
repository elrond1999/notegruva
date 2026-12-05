"use client"

import { useTransition } from "react"
import { DropdownMenu, IconButton } from "@radix-ui/themes"
import { createNoteSet } from "../actions"

/**
 * The secondary way in, behind a ⋯ next to "Last opp filer"
 * (upload-files-link.tsx): an empty set the director fills by hand. It is
 * rarely used, so it is not a button of its own (owner, 2026-11-28).
 * Disabled when a demo org is out of room.
 */
export function CreateNoteSetButton({ disabled = false }: { disabled?: boolean }) {
  const [pending, startTransition] = useTransition()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <IconButton size="3" variant="soft" color="gray" aria-label="Flere valg" loading={pending}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
            <circle cx="3" cy="8" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="13" cy="8" r="1.4" />
          </svg>
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item
          disabled={disabled || pending}
          onSelect={() =>
            startTransition(async () => {
              await createNoteSet()
            })
          }
        >
          Nytt tomt notesett
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}
