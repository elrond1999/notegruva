/**
 * The split a set's analysis suggested (`note_sets.split_suggestion`): the
 * pieces the piece-cluster stage found, as stored, and how to turn one into
 * a move (docs/use-cases.md, UC-6b). Pure, so it can be tested without the
 * DB; `applySplitSuggestion` in note-set-split.ts does the moving. The pieces
 * can also be editions of one song (lib/edition-split.ts).
 */
import { EDITIONS, type Edition } from "@/lib/editions"

export interface SuggestedPiece {
  /** Page ids in source order. */
  fileIds: string[]
  /** The title the piece's pages print, or "". */
  titleGuess: string
  /** The weakest boundary the piece is cut by, 0 to 1. */
  confidence: number
  /** Set on every piece when they are editions of one song, not songs. */
  edition?: Edition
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
    const p = piece as { fileIds: unknown; titleGuess?: unknown; confidence?: unknown; edition?: unknown }
    if (!isStringArray(p.fileIds)) return null
    const edition = EDITIONS.find((e) => e === p.edition)
    pieces.push({
      ...(edition ? { edition } : {}),
      fileIds: p.fileIds,
      titleGuess: typeof p.titleGuess === "string" ? p.titleGuess : "",
      confidence: typeof p.confidence === "number" ? p.confidence : 0,
    })
  }
  if (pieces.length < 2) return null
  return { pieces, detectedAt: typeof raw.detectedAt === "string" ? raw.detectedAt : "" }
}

export interface SplitPlan {
  /** Every piece that still has pages, in page order. */
  pieces: SuggestedPiece[]
  /** The piece that stays in this set. */
  keep: SuggestedPiece
  /** Every other piece, each for a new set. */
  others: SuggestedPiece[]
}

/**
 * Which pages move when a suggestion is applied. The suggestion can be stale
 * (pages deleted or moved since the analysis), so each piece is cut down to
 * the pages still in the set, and a piece left with no pages is dropped. The
 * largest piece keeps the set and its id; ties go to the first. Of two
 * editions the ordinary one keeps it. Null when fewer than two pieces still
 * have pages.
 */
export function planSplit(suggestion: Pick<SplitSuggestion, "pieces">, presentIds: ReadonlySet<string>): SplitPlan | null {
  const pieces = suggestion.pieces
    .map((piece) => ({ ...piece, fileIds: piece.fileIds.filter((id) => presentIds.has(id)) }))
    .filter((piece) => piece.fileIds.length > 0)
  if (pieces.length < 2) return null
  const keep =
    pieces.find((piece) => piece.edition === "ordinary") ??
    pieces.reduce((best, piece) => (piece.fileIds.length > best.fileIds.length ? piece : best))
  return { pieces, keep, others: pieces.filter((piece) => piece !== keep) }
}

/** Old analyses could promote stray OCR to a second piece. Recover a display title only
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
  const counts = new Map<string, number[]>()
  const total = suggestion.pieces.reduce((n, piece) => n + piece.fileIds.length, 0)
  for (const piece of suggestion.pieces) {
    const hits = new Map<string, number>()
    let support = 0
    for (const id of piece.fileIds) {
      const source = names.get(id)?.split(/[\\/]/).pop()?.split(/\.pdf\b/i)[0]
      if (!source) continue
      const raw = (extracts.get(id)?.ocrText ?? "").split(/\r?\n/).slice(0, 12)
      const lines = raw.map(normalize)
      if (piece.titleGuess && lines.includes(normalize(piece.titleGuess))) support++
      // A page number in a separate column can end up on the title line.
      // Keep the full line for checking competing titles and numbered works.
      const prefix = normalize(source) + " "
      const headers = raw.map((line, i) => prefix.startsWith(lines[i] + " ")
        ? lines[i]
        : normalize(line.replace(/\s{2,}\d{1,3}\s*$/, "")))
      for (const line of new Set(headers)) {
        if (line.length >= 8 && /\p{L}/u.test(line) && prefix.startsWith(line + " ")) {
          hits.set(line, (hits.get(line) ?? 0) + 1)
        }
      }
    }
    if (support >= 2) return null
    for (const [title, n] of hits) {
      counts.set(title, [...(counts.get(title) ?? []), n])
    }
  }
  const matches = [...counts].filter(([, hits]) => {
    if (hits.length !== suggestion.pieces.length) return false
    if (hits.every((n, i) => n * 2 >= suggestion.pieces[i].fileIds.length)) return true
    // A small tail can include separately uploaded pages. Require strong
    // support overall and a matching source and header in every piece.
    const matched = hits.reduce((a, b) => a + b, 0)
    return matched >= 5 && matched * 3 >= total * 2
  })
  if (matches.length !== 1) return null
  const title = matches[0][0]
  return title[0].toUpperCase() + title.slice(1)
}
