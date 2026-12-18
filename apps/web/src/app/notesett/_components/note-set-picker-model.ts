/**
 * The rules of the note set picker (note-set-picker.tsx): which rows it
 * lists for a search, which row the keys start on, and how ↑ ↓ move.
 */

export interface PickableSet {
  id: string
  title: string | null
  arranger: string[] | null
  versionLabel?: string
}

export function pickableSetLabel(set: PickableSet): string {
  const title = set.title?.trim() || "Uten tittel"
  const credited = set.arranger && set.arranger.length > 0 ? `${title} (arr. ${set.arranger.join(", ")})` : title
  return set.versionLabel ? `${credited} · ${set.versionLabel}` : credited
}

export type PickerRow =
  | { kind: "new" }
  | { kind: "set"; set: PickableSet; group: "candidate" | "rest" }

/**
 * Every word of the search is somewhere in the title or the arrangers, in
 * any order: "alone home" finds "A Home Alone Christmas", "lavender home"
 * finds it by its arranger.
 */
export function matchesQuery(set: PickableSet, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = pickableSetLabel(set).toLowerCase()
  return words.every((w) => text.includes(w))
}

/**
 * The rows in the order shown: "Nytt notesett" first (when the host offers
 * it), then the likely sets ("Mest sannsynlig"), then the rest. The set the
 * pages are in now is left out.
 */
export function pickerRows(
  sets: readonly PickableSet[],
  opts: { excludeId: string; candidateIds: readonly string[]; query: string; withNew: boolean },
): PickerRow[] {
  const matching = sets.filter((s) => s.id !== opts.excludeId && matchesQuery(s, opts.query))
  const rows: PickerRow[] = opts.withNew ? [{ kind: "new" }] : []
  for (const set of reviewCandidates(matching, opts.candidateIds)) rows.push({ kind: "set", set, group: "candidate" })
  for (const set of matching) if (!opts.candidateIds.includes(set.id)) rows.push({ kind: "set", set, group: "rest" })
  return rows
}

/**
 * The row Enter picks before any arrow is pressed: the first likely set, or
 * the first set the search finds. With no search and no likely set, none:
 * Enter on an empty field must not move pages to whichever set sorts first,
 * and never to a new set.
 */
export function initialHighlight(rows: readonly PickerRow[], query: string): number | null {
  const candidate = rows.findIndex((r) => r.kind === "set" && r.group === "candidate")
  if (candidate < 0 && !query.trim()) return null
  if (rows.filter(r => r.kind === "set" && r.group === "candidate").length > 1) return null
  const first = candidate >= 0 ? candidate : rows.findIndex((r) => r.kind === "set")
  const row = rows[first]
  if (row?.kind !== "set") return null
  // Require an explicit selection when the same work has several editions.
  const title = row.set.title?.trim().toLowerCase()
  if (rows.some(r => r.kind === "set" && r !== row && r.set.title?.trim().toLowerCase() === title)) return null
  return first
}

/** ↓ (`step` 1) or ↑ (-1) from `current`, stopping at the ends. From no
 *  row, ↓ goes to the first and ↑ to the last. */
export function moveHighlight(count: number, current: number | null, step: 1 | -1): number | null {
  if (count === 0) return null
  if (current === null) return step === 1 ? 0 : count - 1
  return Math.min(count - 1, Math.max(0, current + step))
}

/**
 * The sets review thinks the pages belong to, in the order sorting ranked
 * them, so the card can name them and offer a one-click move. A candidate
 * the list does not hold (deleted, or held by the sync) is left out: it
 * cannot take pages now.
 */
export function reviewCandidates(sets: readonly PickableSet[], candidateIds: readonly string[]): PickableSet[] {
  const byId = new Map(sets.map((s) => [s.id, s]))
  return candidateIds.flatMap((id) => {
    const set = byId.get(id)
    return set ? [set] : []
  })
}
