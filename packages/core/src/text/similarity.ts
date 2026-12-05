/** Dice coefficient threshold — ≥ 0.85 means "very similar text". */
export const TEXT_SIMILARITY_THRESHOLD = 0.85

/** Relaxed threshold for near-identical images where OCR may vary. */
export const TEXT_SIMILARITY_THRESHOLD_RELAXED = 0.5

/**
 * Near-identical text threshold — at or above this, pages are duplicates
 * regardless of image distance. Identical OCR text is such a strong signal
 * that the image gate is unnecessary.
 */
export const TEXT_NEAR_IDENTICAL = 0.98

/** Lowercase, collapse whitespace, strip punctuation. */
export function normalizeOcrText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** Bigram Dice coefficient (0–1). Returns 0 for empty inputs. */
export function textSimilarity(a: string, b: string): number {
  const na = normalizeOcrText(a)
  const nb = normalizeOcrText(b)

  if (na.length < 2 || nb.length < 2) return na === nb ? 1 : 0

  const bigrams = (s: string): Map<string, number> => {
    const m = new Map<string, number>()
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2)
      m.set(bg, (m.get(bg) ?? 0) + 1)
    }
    return m
  }

  const biA = bigrams(na)
  const biB = bigrams(nb)

  let intersection = 0
  for (const [bg, countA] of biA) {
    const countB = biB.get(bg) ?? 0
    intersection += Math.min(countA, countB)
  }

  let totalA = 0
  for (const c of biA.values()) totalA += c
  let totalB = 0
  for (const c of biB.values()) totalB += c

  return (2 * intersection) / (totalA + totalB)
}
