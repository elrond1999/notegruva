/**
 * The filter chips above the voice table (docs/use-cases.md, *Reviewing a
 * note set*): which voices need what. A voice can be in several groups at
 * once (a short voice can also need a new scan), so each chip counts the
 * voices it would show, not a share of a total.
 *
 * Pure: shared by the chip bar, the table and their stories.
 */

import { pageVerdict } from "@/lib/page-verdict"
import type { InstrumentRow } from "./voice-validation-summary"

export type VoiceFilter = "all" | "missing" | "short" | "rescan" | "unreviewed" | "approved"

/** Chip order, left to right: the problems first, the good news last. */
export const VOICE_FILTERS: readonly VoiceFilter[] = ["all", "missing", "short", "rescan", "unreviewed", "approved"]

export const VOICE_FILTER_LABEL: Record<VoiceFilter, string> = {
  all: "Alle",
  missing: "Mangler",
  short: "Kan mangle sider",
  rescan: "Trenger ny skann",
  unreviewed: "Ikke gjennomgått",
  approved: "Godkjent",
}

type RowFields = Pick<InstrumentRow, "pages" | "isOptional" | "isStructurallyShort"> & Partial<Pick<InstrumentRow, "source">>

export function rowMatchesFilter(row: RowFields, filter: VoiceFilter): boolean {
  const found = row.pages.length > 0
  switch (filter) {
    case "all":
      return true
    case "missing":
      // A voice a person made by hand is never missing, also with no pages.
      return !found && !row.isOptional && row.source !== "manual"
    case "short":
      return found && row.isStructurallyShort
    case "rescan":
      return row.pages.some((p) => pageVerdict(p) === "rescan")
    case "unreviewed":
      return row.pages.some((p) => pageVerdict(p) === null)
    case "approved":
      return found && row.pages.every((p) => pageVerdict(p) === "approved")
  }
}

/** How many voices each chip would show. */
export function countVoiceFilters(rows: readonly RowFields[]): Record<VoiceFilter, number> {
  const counts = Object.fromEntries(VOICE_FILTERS.map((f) => [f, 0])) as Record<VoiceFilter, number>
  for (const row of rows) {
    for (const f of VOICE_FILTERS) if (rowMatchesFilter(row, f)) counts[f]++
  }
  return counts
}
