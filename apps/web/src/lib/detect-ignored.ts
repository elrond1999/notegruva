import { donePages, type SetDraft } from "@/lib/set-draft"

interface PageIgnoreInput {
  isBlank: boolean
}

/**
 * Determine whether a page should be auto-ignored.
 *
 * We only auto-ignore pages the clean stage flagged as truly blank
 * (stdev-based detection on the cleaned image). Sparse OCR is not a
 * reliable signal: music pages without text labels still carry notation.
 */
export function shouldIgnorePage(input: PageIgnoreInput): boolean {
  return input.isBlank
}

/**
 * Auto-detect and mark ignored pages in a set's draft.
 *
 * Sets `ignoredAt` for newly-qualifying pages and clears it for pages that
 * no longer qualify, so a rule change (or a re-clean that flips `isBlank`)
 * reflects on the next analyze. A member's own decision is left alone, either
 * way (`ignoredSource`). Returns the pages it ignored.
 */
export function detectAndMarkIgnoredPages(draft: SetDraft): Set<string> {
  const ignoredIds = new Set<string>()
  for (const page of donePages(draft)) {
    if (page.ignoredSource === "manual") continue
    const analysis = page.cleanAnalysis as { isBlank?: boolean } | null
    if (shouldIgnorePage({ isBlank: analysis?.isBlank ?? false })) {
      ignoredIds.add(page.id)
      if (!page.ignoredAt) {
        page.ignoredAt = new Date()
        page.ignoredSource = "auto"
      }
    } else if (page.ignoredAt) {
      page.ignoredAt = null
      page.ignoredSource = null
    }
  }
  return ignoredIds
}
