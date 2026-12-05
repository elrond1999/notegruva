"use client"

import Link from "next/link"
import { ReviewCard, type ReviewCardProps } from "./review-card"
import { ReviewActions, type PickableSet } from "./review-actions"
import { reviewCandidates } from "./note-set-picker-model"

/**
 * A "Trenger tilsyn" entry as the home page renders it: the presentational
 * card with Next's client-side links and the real actions. Kept apart from
 * ReviewCard so the card stays storyable (server actions can't load in
 * Storybook).
 */
export function ReviewItem({
  candidateIds,
  sets,
  ...card
}: Omit<ReviewCardProps, "actions" | "LinkComponent" | "candidates"> & {
  candidateIds: string[]
  sets: PickableSet[]
}) {
  return (
    <ReviewCard
      {...card}
      candidates={reviewCandidates(sets, candidateIds).filter((s) => s.id !== card.id)}
      LinkComponent={Link}
      actions={
        <ReviewActions id={card.id} candidateIds={candidateIds} sets={sets} disabled={card.processing} />
      }
    />
  )
}
