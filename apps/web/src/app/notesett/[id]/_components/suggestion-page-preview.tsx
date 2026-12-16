"use client"

import type { KeyboardEvent } from "react"
import { Button, Dialog, Flex, IconButton, Text, VisuallyHidden } from "@radix-ui/themes"
import type { StagingPage } from "@/lib/staging-area"
import { fallBackToImageRoute, pageImageSrc } from "@/lib/file-image"
import { pagesText } from "@/lib/staging-suggestion-text"
import { previewCounter, previewStep, steppedIndex } from "./suggestion-preview-model"

/**
 * A small look at the suggested pages, opened from a thumbnail in
 * `UnsortedSuggestionBanner`. It stays on the set's page: ← and → step
 * through every suggested page, and the banner's two choices sit under the
 * page, so the director can look and decide in one place.
 */
export function SuggestionPagePreview({
  pages,
  index,
  onIndexChange,
  onClose,
  busy,
  onAccept,
  onDismiss,
}: {
  pages: StagingPage[]
  /** The page shown, or null when the preview is closed. */
  index: number | null
  onIndexChange: (index: number) => void
  onClose: () => void
  busy: boolean
  onAccept: () => void
  onDismiss: () => void
}) {
  const page = index == null ? null : pages[index]
  const step = (by: -1 | 1) => {
    if (index != null) onIndexChange(steppedIndex(index, by, pages.length))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const by = previewStep(event.key)
    if (by == null) return
    event.preventDefault()
    step(by)
  }
  const counter = index == null ? null : previewCounter(index, pages.length)

  return (
    <Dialog.Root open={page != null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content
        maxWidth="420px"
        size="2"
        onKeyDown={onKeyDown}
        // Focus the dialog, not the ← button, so no ring shows on open; the
        // arrow keys still reach `onKeyDown`.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.target instanceof HTMLElement) event.target.focus()
        }}
      >
        <VisuallyHidden>
          <Dialog.Title>Usortert side</Dialog.Title>
        </VisuallyHidden>
        {page && index != null && (
          <Flex direction="column" gap="3">
            <Flex align="center" gap="2">
              <IconButton
                size="1"
                variant="ghost"
                color="gray"
                aria-label="Forrige side"
                aria-keyshortcuts="ArrowLeft"
                disabled={index === 0}
                onClick={() => step(-1)}
              >
                ←
              </IconButton>
              <img
                key={page.id}
                src={pageImageSrc(page, "display")}
                onError={fallBackToImageRoute(page.id, "display", page.updatedAt)}
                alt={page.name}
                style={{
                  flex: 1,
                  minWidth: 0,
                  maxHeight: "60vh",
                  objectFit: "contain",
                  background: "white",
                  border: "1px solid var(--gray-a5)",
                  borderRadius: "var(--radius-2)",
                }}
              />
              <IconButton
                size="1"
                variant="ghost"
                color="gray"
                aria-label="Neste side"
                aria-keyshortcuts="ArrowRight"
                disabled={index === pages.length - 1}
                onClick={() => step(1)}
              >
                →
              </IconButton>
            </Flex>
            <Flex align="center" justify="between" gap="2" wrap="wrap">
              <Text size="1" color="gray">
                {counter}
              </Text>
              <Flex gap="2" align="center">
                <Button size="1" variant="ghost" color="gray" disabled={busy} onClick={onDismiss}>
                  Ikke her
                </Button>
                <Button size="1" variant="solid" color="bronze" loading={busy} onClick={onAccept}>
                  Legg til {pagesText(pages.length)}
                </Button>
              </Flex>
            </Flex>
          </Flex>
        )}
      </Dialog.Content>
    </Dialog.Root>
  )
}
