/**
 * A page a person took off its voice (`unassignVoicePage`, "Ukategorisert" on
 * the set's page), and what the pipeline does with it afterwards
 * (docs/spec.md, *Dedupe* and *Expected instruments*).
 *
 * The person said it about the page, not about one scan of it. So:
 * - analysis stores no voice on the page, and
 * - a copy of the page that was already there must not bring the voice back,
 *   while a scan made afterwards is read like any new page and takes the
 *   old one's place.
 *
 * A re-run works the duplicate links out again, so "was already there" can
 * only be told by time: `files.voice_unassigned_at` against each copy's
 * `created_at`. That rule is shared with the rescan mark and lives in
 * lib/later-scan.ts. Pure, so the rules are tested without a database.
 */

type AssignmentSource = "auto" | "manual" | null
type PageCategory = "overview" | "instrument" | "cover" | "score" | null

interface CategoryFields {
  pageCategory: PageCategory
  pageCategorySource: AssignmentSource
}

/**
 * A person gave the page a category that is not "instrument": a cover, an
 * overview, or none (taken off its voice). Such a page has no voice, whatever
 * its text says, so analysis must not store one on it.
 */
export function categoryRulesOutVoice(page: CategoryFields): boolean {
  return page.pageCategorySource === "manual" && page.pageCategory !== "instrument"
}

/** The state `unassignVoicePage` leaves: no category, and a person said so. */
export function isOffVoice(page: CategoryFields): boolean {
  return page.pageCategorySource === "manual" && page.pageCategory === null
}

/**
 * A person gave the page its voice or its category, and did not take it off
 * its voice. Dedupe keeps such a copy in use over an otherwise equal one
 * (lib/dedupe-inputs.ts).
 */
export function placedByHand(page: CategoryFields & { assignedInstrumentSource: AssignmentSource }): boolean {
  return (page.pageCategorySource === "manual" || page.assignedInstrumentSource === "manual") && !isOffVoice(page)
}

/**
 * When the page was taken off its voice, or null when it was not. A row from
 * before `voice_unassigned_at` existed counts from its own upload, so a scan
 * that came after it is still a new one.
 */
export function offVoiceAtMs(
  page: CategoryFields & { voiceUnassignedAt: Date | null; createdAt: Date },
): number | null {
  if (!isOffVoice(page)) return null
  return (page.voiceUnassignedAt ?? page.createdAt).getTime()
}
