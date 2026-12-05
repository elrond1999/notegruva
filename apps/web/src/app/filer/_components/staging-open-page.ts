/**
 * Which page the staging area's lightbox shows after pages left the list.
 * The picker opens over the lightbox, so after "Legg i notesett…" the moved
 * pages vanish while it is open. The reviewer goes on with the next page
 * still here (the one after, else the one before), and the lightbox closes
 * when none is left.
 */
export function pageAfterRemoval(
  before: readonly string[],
  after: readonly string[],
  openId: string,
): string | null {
  if (after.includes(openId)) return openId
  const still = new Set(after)
  const at = before.indexOf(openId)
  if (at < 0) return after[0] ?? null
  for (let i = at + 1; i < before.length; i++) if (still.has(before[i])) return before[i]
  for (let i = at - 1; i >= 0; i--) if (still.has(before[i])) return before[i]
  return null
}
