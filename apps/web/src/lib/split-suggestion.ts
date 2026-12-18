/**
 * The split a set's analysis suggested (`note_sets.split_suggestion`): the
 * pieces the piece-cluster stage found, as stored, and how to turn one into
 * a move (docs/use-cases.md, UC-6b). Pure, so it can be tested without the
 * DB; `applySplitSuggestion` in note-set-split.ts does the moving.
 */

export interface SuggestedPiece {
  /** Page ids in source order. */
  fileIds: string[]
  /** The title the piece's pages print, or "". */
  titleGuess: string
  /** The weakest boundary the piece is cut by, 0 to 1. */
  confidence: number
}

export interface SplitSuggestion {
  pieces: SuggestedPiece[]
  /** When analysis found it (ISO). */
  detectedAt: string
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string")
}

/** The stored jsonb as a suggestion, or null for anything else. */
export function parseSplitSuggestion(value: unknown): SplitSuggestion | null {
  if (!value || typeof value !== "object" || !("pieces" in value)) return null
  const raw = value as { pieces: unknown; detectedAt?: unknown }
  if (!Array.isArray(raw.pieces)) return null
  const pieces: SuggestedPiece[] = []
  for (const piece of raw.pieces) {
    if (!piece || typeof piece !== "object" || !("fileIds" in piece)) return null
    const p = piece as { fileIds: unknown; titleGuess?: unknown; confidence?: unknown }
    if (!isStringArray(p.fileIds)) return null
    pieces.push({
      fileIds: p.fileIds,
      titleGuess: typeof p.titleGuess === "string" ? p.titleGuess : "",
      confidence: typeof p.confidence === "number" ? p.confidence : 0,
    })
  }
  if (pieces.length < 2) return null
  return { pieces, detectedAt: typeof raw.detectedAt === "string" ? raw.detectedAt : "" }
}

export interface SplitPlan {
  /** The piece that stays in this set: the one with the most pages. */
  keep: SuggestedPiece
  /** The pages of every other piece, one group per new set. */
  groups: string[][]
}

/**
 * Which pages move when a suggestion is applied. The suggestion can be stale
 * (pages deleted or moved since the analysis), so each piece is cut down to
 * the pages still in the set, and a piece left with no pages is dropped. The
 * largest piece keeps the set and its id; ties go to the first. Null when
 * fewer than two pieces still have pages.
 */
export function planSplit(suggestion: SplitSuggestion, presentIds: ReadonlySet<string>): SplitPlan | null {
  const pieces = suggestion.pieces
    .map((piece) => ({ ...piece, fileIds: piece.fileIds.filter((id) => presentIds.has(id)) }))
    .filter((piece) => piece.fileIds.length > 0)
  if (pieces.length < 2) return null
  const keep = pieces.reduce((best, piece) => (piece.fileIds.length > best.fileIds.length ? piece : best))
  return {
    keep,
    groups: pieces.filter((piece) => piece !== keep).map((piece) => piece.fileIds),
  }
}

/** Old analyses could promote stray OCR to a second piece. Only suppress
 * when the same substantial header matches the source name on both sides
 * and none of the competing guesses is repeated on its own pages. */
export function sharedSourceTitle(
  suggestion: SplitSuggestion | null,
  pages: { id: string; originalName: string; ignoredAt?: unknown }[],
  extracts: ReadonlyMap<string, { ocrText?: string }>,
): string | null {
  if (!suggestion) return null
  const names = new Map(pages.filter(p => !p.ignoredAt).map(p => [p.id, p.originalName]))
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
  const counts = new Map<string, number>()
  for (const piece of suggestion.pieces) {
    const hits = new Map<string, number>()
    let support = 0
    for (const id of piece.fileIds) {
      const source = names.get(id)?.split(/[\\/]/).pop()?.split(/\.pdf\b/i)[0]
      if (!source) continue
      const lines = (extracts.get(id)?.ocrText ?? "").split(/\r?\n/).slice(0, 12).map(normalize)
      if (piece.titleGuess && lines.includes(normalize(piece.titleGuess))) support++
      for (const line of new Set(lines)) {
        if (line.length >= 8 && /\p{L}/u.test(line) && (normalize(source) + " ").startsWith(line + " ")) {
          hits.set(line, (hits.get(line) ?? 0) + 1)
        }
      }
    }
    if (support >= 2) return null
    for (const [title, n] of hits) {
      if (n >= Math.ceil(piece.fileIds.length / 2)) counts.set(title, (counts.get(title) ?? 0) + 1)
    }
  }
  const matches = [...counts].filter(([, n]) => n === suggestion.pieces.length)
  if (matches.length !== 1) return null
  const title = matches[0][0]
  return title[0].toUpperCase() + title.slice(1)
}
