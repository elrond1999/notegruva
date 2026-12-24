"use client"

import type { ComponentType, ReactNode } from "react"
import { Flex, IconButton, Text } from "@radix-ui/themes"
import { NoteSpinner } from "./note-spinner"
import { savingText, type SaveStatus } from "./save-queue"

type LinkLike = ComponentType<{ href: string; children: ReactNode }>
// The host passes next/link; stories use this plain anchor.
const PlainLink: LinkLike = ({ href, children }) => <a href={href}>{children}</a>

/**
 * "Lagrer …" while small changes are saved in the background (save-queue.ts),
 * "Prøver igjen …" while the server is away, or what failed to save. It never
 * covers a page or moves anything, and it never needs a click: only an error
 * can be closed. An error about another page than the one on screen (`view`)
 * names it and links to it.
 */
export function BackgroundSavesIndicator({
  status,
  view = null,
  onDismiss,
  LinkComponent: Link = PlainLink,
}: {
  status: SaveStatus
  /** The view this indicator stands on (`useSaveView`), or null in the top bar. */
  view?: string | null
  onDismiss: () => void
  LinkComponent?: LinkLike
}) {
  const { error } = status
  if (error) {
    const elsewhere = error.about && error.view !== view ? error.about : null
    return (
      <Flex align="center" gap="1" role="alert" className="background-saves" data-state="error">
        <Text size="1" color="red">
          {elsewhere && (
            <>
              <Link href={elsewhere.href}>{elsewhere.label}</Link>
              {": "}
            </>
          )}
          {error.text}
        </Text>
        <IconButton size="1" variant="ghost" color="gray" aria-label="Lukk" onClick={onDismiss}>
          ✕
        </IconButton>
      </Flex>
    )
  }
  const text = savingText(status)
  if (!text) return null
  return (
    <Flex align="center" gap="1" className="background-saves" data-state="saving" aria-live="polite">
      <Text size="1" color="gray" style={{ color: "var(--accent-11)" }}>
        <NoteSpinner size={14} label={text} />
      </Text>
      <Text size="1" color="gray" className="background-saves-text">
        {text}
      </Text>
    </Flex>
  )
}
