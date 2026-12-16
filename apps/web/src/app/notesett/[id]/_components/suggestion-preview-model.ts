/** Which way a key steps through the suggested pages, or null for any other key. */
export function previewStep(key: string): -1 | 1 | null {
  if (key === "ArrowLeft") return -1
  if (key === "ArrowRight") return 1
  return null
}

/** The page after stepping `by` from `index`, held inside the list (no wrap). */
export function steppedIndex(index: number, by: -1 | 1, count: number): number {
  return Math.min(Math.max(index + by, 0), Math.max(count - 1, 0))
}

/** "2 av 12", or nothing for a single page. */
export function previewCounter(index: number, count: number): string | null {
  return count > 1 ? `${index + 1} av ${count}` : null
}
