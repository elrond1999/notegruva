"use client"

import { Button, Flex, Text } from "@radix-ui/themes"

/**
 * The bar that floats at the bottom of a note set's page while pages are
 * ticked in the gallery (note-set-detail.tsx holds the ticked ids). Its
 * actions move the pages out of this set: to a new note set, into one the
 * director picks, or to the staging area (*Usorterte sider*), where they
 * wait to be placed. Presentational, so it can be storied.
 */
export function PageSelectionBar({
  count,
  busy,
  disabledReason,
  error,
  onMoveToNew,
  onMoveToExisting,
  onMoveToStaging,
  onCancel,
}: {
  count: number
  /** A move is running. */
  busy: boolean
  /** Why nothing can be moved right now (the set is being processed), or null. */
  disabledReason: string | null
  error: string | null
  onMoveToNew: () => void
  onMoveToExisting: () => void
  onMoveToStaging: () => void
  onCancel: () => void
}) {
  const noun = count === 1 ? "side" : "sider"
  const blocked = busy || count === 0 || disabledReason !== null
  return (
    <div
      role="region"
      aria-label="Valgte sider"
      style={{
        position: "fixed",
        left: "50%",
        bottom: "var(--space-5)",
        transform: "translateX(-50%)",
        zIndex: 50,
        maxWidth: "calc(100vw - 32px)",
        background: "var(--color-panel-solid)",
        border: "var(--hairline)",
        borderRadius: "var(--radius-3)",
        boxShadow: "0 12px 32px -12px var(--gray-a8)",
        padding: "var(--space-3) var(--space-4)",
      }}
    >
      <Flex align="center" gap="4" wrap="wrap">
        <Flex direction="column" gap="0">
          <Text size="2" weight="medium">
            {count} {noun} valgt
          </Text>
          {error ? (
            <Text size="1" color="red">
              {error}
            </Text>
          ) : disabledReason ? (
            <Text size="1" color="gray">
              {disabledReason}
            </Text>
          ) : null}
        </Flex>
        <Flex gap="2" wrap="wrap">
          <Button variant="soft" color="gray" onClick={onCancel} disabled={busy}>
            Avbryt
          </Button>
          <Button
            variant="soft"
            color="gray"
            onClick={onMoveToStaging}
            disabled={blocked}
            title="Sidene venter under Usorterte sider til noen plasserer dem, eller en senere skanning gjør det"
          >
            Flytt til usorterte
          </Button>
          <Button
            variant="soft"
            onClick={onMoveToExisting}
            disabled={blocked}
            title="Flytt sidene inn i et notesett som finnes"
          >
            Flytt til notesett…
          </Button>
          <Button
            variant="solid"
            color="bronze"
            onClick={onMoveToNew}
            disabled={blocked}
            loading={busy}
            title="Sidene blir et nytt notesett, som analyseres for seg"
          >
            Flytt til nytt notesett
          </Button>
        </Flex>
      </Flex>
    </div>
  )
}
