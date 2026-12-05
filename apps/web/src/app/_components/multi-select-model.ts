/**
 * The pure half of `useMultiSelect` (use-multi-select.ts), the one way the
 * product selects several things at once: note set cards on the home page,
 * pages in a set's gallery, pages in the staging area. Which ids a click or
 * a key leaves selected, and where an arrow key moves focus. Kept apart from
 * React so it can be unit-tested and driven by a story.
 */

/** The ids from `from` to `to` inclusive in page order, or null when either
 *  has left the page (deleted, merged away, filtered out). */
export function rangeBetween(ids: readonly string[], from: string, to: string): string[] | null {
  const a = ids.indexOf(from)
  const b = ids.indexOf(to)
  if (a < 0 || b < 0) return null
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1)
}

/**
 * The selection after a click on `id`. A plain click toggles it. With
 * `range` (shift held) and an anchor (the id clicked last) still on the
 * page, the anchor's state spreads over every id between the two instead:
 * shift-click after a tick ticks the run, after an untick it unticks the
 * run, the way file managers and mail clients do.
 */
export function toggleSelection(
  prev: ReadonlySet<string>,
  ids: readonly string[],
  anchor: string | null,
  id: string,
  range: boolean,
): ReadonlySet<string> {
  const next = new Set(prev)
  const run = range && anchor !== null ? rangeBetween(ids, anchor, id) : null
  if (run && anchor !== null) {
    const on = prev.has(anchor)
    for (const member of run) {
      if (on) next.add(member)
      else next.delete(member)
    }
  } else if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** Shift+arrow: everything from the anchor to the newly focused id is
 *  added, and nothing already selected is dropped. */
export function extendSelection(
  prev: ReadonlySet<string>,
  ids: readonly string[],
  anchor: string,
  to: string,
): ReadonlySet<string> {
  const run = rangeBetween(ids, anchor, to)
  if (!run) return prev
  const next = new Set(prev)
  for (const id of run) next.add(id)
  return next
}

/** Only the ids still on the page: a selected item that left it (moved,
 *  deleted, hidden by a search) is not acted on. */
export function presentSelection(selected: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> {
  const present = ids.filter((id) => selected.has(id))
  return present.length === selected.size ? selected : new Set(present)
}

export type Direction = "left" | "right" | "up" | "down"

/** Where an item sits on screen (getBoundingClientRect). */
export interface ItemBox {
  id: string
  left: number
  top: number
  width: number
  height: number
}

/**
 * The item an arrow key moves focus to, or null at an edge. Left and right
 * walk the page order, so right on the last item of a row goes to the first
 * of the next row, like a text cursor. Up and down are spatial: the nearest
 * row above or below, and in it the item whose middle is closest to this
 * one's. That works across several grids on one page (the staging area has a
 * grid per upload), and whatever the column count is at this width.
 */
export function neighborInDirection(boxes: readonly ItemBox[], fromId: string, dir: Direction): string | null {
  const index = boxes.findIndex((b) => b.id === fromId)
  if (index < 0) return boxes[0]?.id ?? null
  if (dir === "left") return boxes[index - 1]?.id ?? null
  if (dir === "right") return boxes[index + 1]?.id ?? null

  const from = boxes[index]
  const midX = from.left + from.width / 2
  const midY = from.top + from.height / 2
  // A box is in another row when its middle is past this box's edge.
  const candidates = boxes.filter((b) => {
    const y = b.top + b.height / 2
    return dir === "down" ? y > from.top + from.height : y < from.top
  })
  if (candidates.length === 0) return null
  const rowGap = (b: ItemBox) => Math.abs(b.top + b.height / 2 - midY)
  const nearestRow = Math.min(...candidates.map(rowGap))
  // Rows on one grid share a top; allow a little slack for rounding.
  const row = candidates.filter((b) => rowGap(b) - nearestRow < from.height / 2)
  let best = row[0]
  for (const b of row) {
    if (Math.abs(b.left + b.width / 2 - midX) < Math.abs(best.left + best.width / 2 - midX)) best = b
  }
  return best.id
}
