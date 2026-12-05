"use client"

import { Button, Checkbox, Flex, Text } from "@radix-ui/themes"
import type { SyncPages } from "./external-sync"
import { UploadButton } from "./upload-button"

/** The presentational halves of the home page's selection (set-selection.tsx),
 *  apart from the server actions so they can be storied. */

/** The tick box in a note set card's corner. `range` is true on a
 *  shift-click (or shift+space), which ticks a run of cards at once. */
export function SelectionCheckboxView({
  checked,
  onToggle,
}: {
  checked: boolean
  onToggle: (opts: { range: boolean }) => void
}) {
  return (
    <Flex
      align="center"
      justify="center"
      title="Velg notesettet for å godkjenne, laste opp eller slå sammen flere på en gang. Hold Shift for å velge flere på rad."
      style={{
        width: 24,
        height: 24,
        background: "var(--color-panel-solid)",
        borderRadius: "var(--radius-2)",
        boxShadow: "0 0 0 1px var(--gray-a5)",
      }}
    >
      <Checkbox
        size="2"
        aria-label="Velg notesett"
        checked={checked}
        // The click carries the modifier, which `onCheckedChange` does not;
        // the box is controlled, so the click is the whole toggle. Space on
        // the box clicks it too, so the keyboard goes the same way.
        onClick={(e) => onToggle({ range: e.shiftKey })}
        // A shift-click would otherwise also select the text between the cards.
        onMouseDown={(e) => {
          if (e.shiftKey) e.preventDefault()
        }}
      />
    </Flex>
  )
}

/** Which of the bar's actions is running. */
export type SelectionBusy = "merge" | "approve" | null

/** The bar that floats at the bottom while note sets are ticked. */
export interface SelectionBarViewProps {
  count: number
  /** Ticked sets that are ready to be approved. "Godkjenn" is hidden at 0. */
  approvable: number
  /** Ticked sets that are approved and can be uploaded. Null hides the
   *  button. */
  uploadable: number | null
  /** Why the upload cannot start right now (another run is going). */
  uploadDisabledReason: string | null
  busy: SelectionBusy
  error: string | null
  onMerge: () => void
  onApprove: () => void
  /** Asks first: only approved voices, or all of them. */
  onUpload: (pages: SyncPages) => void
  onCancel: () => void
}

export function SelectionBarView({
  count,
  approvable,
  uploadable,
  uploadDisabledReason,
  busy,
  error,
  onMerge,
  onApprove,
  onUpload,
  onCancel,
}: SelectionBarViewProps) {
  const partOf = (n: number) => (n < count ? ` (${n} av ${count})` : "")
  return (
    <div
      role="region"
      aria-label="Valgte notesett"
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
            {count} notesett valgt
          </Text>
          {error && (
            <Text size="1" color="red">
              {error}
            </Text>
          )}
        </Flex>
        <Flex gap="2" wrap="wrap">
          <Button variant="soft" color="gray" onClick={onCancel} disabled={busy !== null}>
            Avbryt
          </Button>
          <Button
            variant="soft"
            onClick={onMerge}
            disabled={count < 2 || busy !== null}
            loading={busy === "merge"}
            title={count < 2 ? "Velg minst to notesett for å slå dem sammen" : "Samle sidene i ett notesett"}
          >
            Slå sammen
          </Button>
          {approvable > 0 && (
            <Button
              variant="soft"
              color="green"
              onClick={onApprove}
              disabled={busy !== null}
              loading={busy === "approve"}
              title="Du har sett over sidene og stemmene: notesettene kan lastes opp til Styreportalen"
            >
              Godkjenn{partOf(approvable)}
            </Button>
          )}
          {uploadable !== null && uploadable > 0 && (
            <UploadButton
              label={`Last opp til Styreportalen${partOf(uploadable)}`}
              disabled={busy !== null || uploadDisabledReason !== null}
              title={uploadDisabledReason ?? undefined}
              onStart={onUpload}
            />
          )}
        </Flex>
      </Flex>
    </div>
  )
}
