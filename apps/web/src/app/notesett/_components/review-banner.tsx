"use client"

import type { ReactNode } from "react"
import { Badge, Flex, Text } from "@radix-ui/themes"
import { REVIEW_REASON_TEXT } from "./review-card"
import type { PickableSet } from "./note-set-picker-model"
import { ReviewCandidatesLine, type ReviewLink } from "./review-candidates-line"

/**
 * "Trenger tilsyn" on the set's own page: the notification email links here,
 * so the decision has to be available here too, not only on the home page.
 * Presentational; the actions come in as a slot (see review-banner-item.tsx)
 * so this stays storyable.
 */
export function ReviewBanner({
  reason,
  fileCount,
  candidates = [],
  actions,
  LinkComponent,
}: {
  reason: string
  fileCount: number
  /** The sets sorting thinks the pages belong to, named with links. */
  candidates?: readonly PickableSet[]
  actions?: ReactNode
  LinkComponent?: ReviewLink
}) {
  return (
    <Flex
      gap="4"
      p="3"
      align="center"
      wrap="wrap"
      style={{
        background: "var(--gray-1)",
        border: "1px solid var(--amber-a6)",
        borderRadius: "var(--radius-4)",
      }}
    >
      <Flex direction="column" gap="1" style={{ flex: 1, minWidth: 220 }}>
        <Flex align="center" gap="2" wrap="wrap">
          <Text size="3" weight="medium">
            Trenger tilsyn
          </Text>
          <Badge color="amber" variant="soft" size="1">
            {REVIEW_REASON_TEXT[reason] ?? reason}
          </Badge>
        </Flex>
        <Text size="2" color="gray">
          Notegruva var usikker på hvor {fileCount === 1 ? "denne siden" : `disse ${fileCount} sidene`}{" "}
          hører hjemme. Behold dem som et eget notesett, eller flytt dem dit de hører til.
        </Text>
        <ReviewCandidatesLine candidates={candidates} LinkComponent={LinkComponent} />
      </Flex>
      {actions && <div style={{ flexShrink: 0 }}>{actions}</div>}
    </Flex>
  )
}
