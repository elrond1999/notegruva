import { loadSuggestionForSet } from "@/lib/staging-area"
import { UnsortedSuggestionItem } from "./unsorted-suggestion-item"

/**
 * The banner of unsorted pages that may belong to this set, loaded on the
 * server apart from the rest of the page: the page passes it to the client
 * inside a Suspense boundary, so reading the staging area never holds up the
 * set itself. Renders nothing when no page fits.
 */
export async function UnsortedSuggestionSlot({ orgId, noteSetId }: { orgId: string; noteSetId: string }) {
  const suggestion = await loadSuggestionForSet(orgId, noteSetId)
  return suggestion ? <UnsortedSuggestionItem noteSetId={noteSetId} suggestion={suggestion} /> : null
}
