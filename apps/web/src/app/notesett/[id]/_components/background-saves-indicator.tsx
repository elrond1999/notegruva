"use client"

import { Flex, IconButton, Text } from "@radix-ui/themes"
import { NoteSpinner } from "@/app/_components/note-spinner"
import { savingText } from "./background-saves"

/**
 * "Lagrer …" beside the set's title while small changes are saved in the
 * background (use-background-saves.ts), or what failed to save. It sits in
 * the title's eyebrow line, so it never covers a page or moves anything, and
 * it never needs a click: only an error can be closed.
 */
export function BackgroundSavesIndicator({
  running,
  error,
  onDismiss,
}: {
  running: number
  error: string | null
  onDismiss: () => void
}) {
  const text = savingText(running)
  if (error) {
    return (
      <Flex align="center" gap="1" role="alert" className="background-saves">
        <Text size="1" color="red">
          {error}
        </Text>
        <IconButton size="1" variant="ghost" color="gray" aria-label="Lukk" onClick={onDismiss}>
          ✕
        </IconButton>
      </Flex>
    )
  }
  if (!text) return null
  return (
    <Flex align="center" gap="1" className="background-saves" aria-live="polite">
      <Text size="1" color="gray" style={{ color: "var(--accent-11)" }}>
        <NoteSpinner size={14} label={text} />
      </Text>
      <Text size="1" color="gray">
        {text}
      </Text>
    </Flex>
  )
}
