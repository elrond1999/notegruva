/**
 * What a sync writes to the entry's `Komplett` flag. The portal checks it by
 * default, so an entry nobody touched claims to be complete. See
 * `docs/specs/third-party-ingest-styreportalen.md#komplett`.
 */
import type { VoiceSummary } from "@/lib/note-set-status"
import type { IngestWarning } from "../types"

/**
 * The set's own voice check passed: there is an overview to count against,
 * no voice it lists is missing and none looks short. Without an overview the
 * "X / Y" count has no denominator, so we cannot claim complete. A set with
 * only a score has no part at all, so it is not complete either, though its
 * status is "Klar til godkjenning".
 */
export function voicesComplete(summary: VoiceSummary | null): boolean {
  return (
    summary !== null &&
    !summary.scoreOnly &&
    summary.hasOverview &&
    summary.missing.length === 0 &&
    summary.short.length === 0
  )
}

/**
 * True: set "Ja". False: set "Nei". Null: leave the entry's flag as it is.
 *
 * - "Ja" only when the set is complete and every part reached the entry (a
 *   part held back as not approved did not; one sent without its pages
 *   nobody approved did, since the flag is about voices). That
 *   holds for any entry, ours or the band's: it now has every voice.
 * - "Nei" only on an entry Notegruva made. An entry the band made may have
 *   the voices our set lacks as its own files, so its flag is the band's call.
 */
export function entryCompleteFlag(input: {
  voicesComplete: boolean
  warnings: ReadonlyArray<IngestWarning>
  entryCreated: boolean | null
}): boolean | null {
  const leftOut = input.warnings.some(
    (w) => w.kind === "missing-voice" || w.kind === "create-failed" || w.kind === "not-approved",
  )
  if (input.voicesComplete && !leftOut) return true
  return input.entryCreated === true ? false : null
}
