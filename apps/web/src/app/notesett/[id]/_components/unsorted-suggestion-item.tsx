"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { acceptSuggestion, dismissSuggestion } from "@/app/filer/actions"
import { errorMessage } from "@/lib/error-message"
import { STAGING_HREF } from "@/lib/staging-href"
import type { StagingSuggestion } from "@/lib/staging-area"
import { SUGGESTIONS_ANCHOR, suggestionReasonText } from "@/lib/staging-suggestion-text"
import { UnsortedSuggestionBanner } from "./unsorted-suggestion-banner"

/** The banner with the real actions; the page refreshes after each. */
export function UnsortedSuggestionItem({
  noteSetId,
  suggestion,
}: {
  noteSetId: string
  suggestion: StagingSuggestion
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = suggestion.pages.map((p) => p.id)

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true)
    try {
      const failed = await work()
      setError(failed)
      if (!failed) router.refresh()
    } catch (err) {
      setError(errorMessage(err, "Noe gikk galt"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <UnsortedSuggestionBanner
      pages={suggestion.pages}
      reason={suggestionReasonText(suggestion.reasons)}
      seeHref={`${STAGING_HREF}#${SUGGESTIONS_ANCHOR}`}
      busy={busy}
      error={error}
      onAccept={() =>
        run(async () => {
          const result = await acceptSuggestion(ids, noteSetId)
          return "error" in result ? result.error : null
        })
      }
      onDismiss={() =>
        run(async () => {
          await dismissSuggestion(ids, noteSetId)
          return null
        })
      }
      LinkComponent={Link}
    />
  )
}
