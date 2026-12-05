"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { ReviewBanner } from "./review-banner"
import { ReviewActions, type PickableSet } from "./review-actions"
import { reviewCandidates } from "./note-set-picker-model"

/**
 * The review banner with the real decisions. After "Hører til…" the set this
 * page shows no longer exists (its pages moved), so the browser goes to the
 * set they moved into.
 */
export function ReviewBannerItem({
  id,
  reason,
  fileCount,
  candidateIds,
  sets,
  disabled,
}: {
  id: string
  reason: string
  fileCount: number
  candidateIds: string[]
  sets: PickableSet[]
  disabled: boolean
}) {
  const router = useRouter()
  return (
    <ReviewBanner
      reason={reason}
      fileCount={fileCount}
      candidates={reviewCandidates(sets, candidateIds).filter((s) => s.id !== id)}
      LinkComponent={Link}
      actions={
        <ReviewActions
          id={id}
          candidateIds={candidateIds}
          sets={sets}
          disabled={disabled}
          onKept={() => router.refresh()}
          onMoved={(targetId) => router.push(`/notesett/${targetId}`)}
        />
      }
    />
  )
}
