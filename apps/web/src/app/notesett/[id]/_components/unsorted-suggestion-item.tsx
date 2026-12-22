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
import { useBackgroundSavesContext } from "./use-background-saves"

/**
 * The banner with the real actions. "Legg i" refreshes the page, since the
 * pages join the set. "Ikke her" hides the banner at once and stores the
 * answer in the background, so the member can go on working on the set; the
 * banner comes back with the error only if storing it failed.
 */
export function UnsortedSuggestionItem({
  noteSetId,
  suggestion,
}: {
  noteSetId: string
  suggestion: StagingSuggestion
}) {
  const router = useRouter()
  const saves = useBackgroundSavesContext()
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = suggestion.pages.map((p) => p.id)

  if (dismissed) return null

  const accept = async () => {
    // On the set's page: the banner goes at once and the pages are added
    // behind; they show in the set with the refresh after the save.
    if (saves) {
      setError(null)
      setDismissed(true)
      saves.save({
        failText: "Kunne ikke legge sidene i notesettet.",
        run: () => acceptSuggestion(ids, noteSetId),
        onFailed: () => setDismissed(false),
      })
      return
    }
    setBusy(true)
    try {
      const result = await acceptSuggestion(ids, noteSetId)
      const failed = "error" in result ? result.error : null
      setError(failed)
      if (!failed) router.refresh()
    } catch (err) {
      setError(errorMessage(err, "Noe gikk galt"))
    } finally {
      setBusy(false)
    }
  }

  const dismiss = () => {
    setError(null)
    setDismissed(true)
    const failText = "Kunne ikke lagre «Ikke her»"
    const failed = (message: string) => {
      setError(message)
      setDismissed(false)
      return true
    }
    const run = () => dismissSuggestion(ids, noteSetId)
    if (saves) saves.save({ failText, run, onFailed: failed })
    else run().catch((err: unknown) => failed(errorMessage(err, failText)))
  }

  return (
    <UnsortedSuggestionBanner
      pages={suggestion.pages}
      reason={suggestionReasonText(suggestion.reasons)}
      seeHref={`${STAGING_HREF}#${SUGGESTIONS_ANCHOR}`}
      busy={busy}
      error={error}
      onAccept={() => void accept()}
      onDismiss={dismiss}
      LinkComponent={Link}
    />
  )
}
