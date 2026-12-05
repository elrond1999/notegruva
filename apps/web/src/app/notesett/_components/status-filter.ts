import { NOTE_SET_STATUS_ORDER, NOTE_SET_STATUS_TEXT, type NoteSetStatus } from "@/lib/note-set-status"

/**
 * The home page's filter chips: one chip per stage that has sets, plus
 * *Trenger tilsyn* and *Alle*, each with its count. The chips are the page's
 * overview (they replaced the status strip and the section headings, owner
 * 2026-11-28), and a click shows only that stage. Pure, so the rules are
 * tested; the chips themselves are in note-set-search.tsx.
 */

/** Which sets show: all, the ones sorting was unsure about, or one stage. */
export type StatusFilter = "all" | "review" | NoteSetStatus

/** What the filter needs to know about one set. */
export interface FilterEntry {
  /** In *Trenger tilsyn* (a review reason is set): shown there, not under its stage. */
  review: boolean
  status: NoteSetStatus
}

export interface FilterChip {
  key: StatusFilter
  label: string
  count: number
  /** The chip's colour: the stage's own, amber for review. */
  color: "gray" | "amber" | "red" | "orange" | "green" | "bronze"
  hint: string | null
}

/** Whether a set shows under the filter. */
export function matchesFilter(entry: FilterEntry | undefined, filter: StatusFilter): boolean {
  if (filter === "all" || !entry) return true
  if (filter === "review") return entry.review
  return !entry.review && entry.status === filter
}

/**
 * The chips, in workflow order: *Alle*, *Trenger tilsyn*, then each stage.
 * `ids` are the sets the search lets through, so the counts follow the
 * search. A chip with no set is left out, except the one that is picked,
 * so it can still be seen and unpicked while a search hides its sets.
 */
export function filterChips(
  entries: Readonly<Record<string, FilterEntry>>,
  ids: readonly string[],
  picked: StatusFilter,
): FilterChip[] {
  const shown = ids.flatMap((id) => entries[id] ?? [])
  const count = (filter: StatusFilter) => shown.filter((e) => matchesFilter(e, filter)).length
  const chips: FilterChip[] = [{ key: "all", label: "Alle", count: shown.length, color: "gray", hint: null }]
  const review = count("review")
  if (review > 0 || picked === "review") {
    chips.push({
      key: "review",
      label: "Trenger tilsyn",
      count: review,
      color: "amber",
      hint: "Notegruva var usikker på hvor sidene hører hjemme",
    })
  }
  for (const status of NOTE_SET_STATUS_ORDER) {
    const n = count(status)
    if (n === 0 && picked !== status) continue
    const text = NOTE_SET_STATUS_TEXT[status]
    chips.push({ key: status, label: text.label, count: n, color: text.color, hint: text.hint })
  }
  return chips
}

const FILTERS: readonly StatusFilter[] = ["all", "review", ...NOTE_SET_STATUS_ORDER]

/** A saved filter read back; anything unknown is "all". */
export function parseStatusFilter(value: string | null | undefined): StatusFilter {
  return FILTERS.find((f) => f === value) ?? "all"
}

/**
 * The filter to start with after a reload: the saved one, unless no set is
 * at that stage any more (the sets moved on), so the page never opens empty.
 */
export function restoredFilter(entries: Readonly<Record<string, FilterEntry>>, saved: StatusFilter): StatusFilter {
  if (saved === "all") return "all"
  return Object.values(entries).some((e) => matchesFilter(e, saved)) ? saved : "all"
}
