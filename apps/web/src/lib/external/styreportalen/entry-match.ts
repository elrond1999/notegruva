/**
 * Which archive entry a note set's first upload should go into, so a song
 * that arrives in two halves (some voices now, the rest weeks later as a new
 * note set) ends up in one entry instead of two. Pure: the caller collects the
 * entries (other synced note sets, the portal's Notearkiv list) and passes
 * them in. See
 * `docs/specs/third-party-ingest-styreportalen.md#adding-to-an-existing-entry`.
 */

/** An archive entry a note set could be added to. */
export interface ArchiveEntry {
  externalId: string
  title: string
  /** The entry's Arrangør, when known. */
  arranger: string | null
  /** The portal's Arkivnummer, when read from the Notearkiv list. */
  archiveNumber: string | null
  /** How many notefils the entry has, when read from the Notearkiv list. */
  fileCount: number | null
  /** The Notegruva note set that made the entry, if any. */
  noteSetId: string | null
}

/**
 * The archive entries worth offering for a note set, best first: the same or
 * a near title (ignoring case, accents and punctuation), and among equal
 * titles the one whose arranger agrees with ours first and one whose arranger
 * is clearly someone else last. Nothing is added to
 * an entry without asking (decided 2026-11-10), however sure the match: an
 * entry is one arrangement, the same title can be another one, and the
 * director chooses. An entry whose arranger is clearly someone else is still
 * offered.
 */
export function matchEntries(
  set: { title: string; arranger: ReadonlyArray<string> },
  entries: ReadonlyArray<ArchiveEntry>,
): ArchiveEntry[] {
  const title = normalizeTitle(set.title)
  if (!title) return []
  // Ours: 2. Unknown on a side: 1. Clearly someone else: 0.
  const arranger = (entry: ArchiveEntry) =>
    arrangerAgrees(set.arranger, entry.arranger) ? 2 : arrangerConflicts(set.arranger, entry.arranger) ? 0 : 1
  return dedupe(entries)
    .map((entry) => ({ entry, score: titleSimilarity(title, normalizeTitle(entry.title)) }))
    .filter((s) => s.score >= NEAR)
    .sort((a, b) => b.score - a.score || arranger(b.entry) - arranger(a.entry))
    .map((s) => s.entry)
}

/** Similarity a title needs to be offered at all. */
const NEAR = 0.75

/**
 * Lower case, no accents or punctuation, single spaces. Norwegian letters fold
 * too (ø → o, æ → ae), since OCR and hand-typed titles differ there.
 */
export function normalizeTitle(s: string): string {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/**
 * 1 for the same normalized title. Otherwise the best of: the share of words
 * the two have in common, and how few letters differ (an OCR slip). Every word
 * of a short title inside a longer one ("Fresh" in "Fresh (arr. X)") counts
 * as near when the short one has at least two words.
 */
export function titleSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const wa = new Set(a.split(" "))
  const wb = new Set(b.split(" "))
  const shared = [...wa].filter((w) => wb.has(w)).length
  const jaccard = shared / (wa.size + wb.size - shared)
  const shorter = Math.min(wa.size, wb.size)
  const contained = shorter >= 2 && shared === shorter ? NEAR : 0
  const letters = 1 - levenshtein(a, b) / Math.max(a.length, b.length)
  return Math.min(0.99, Math.max(jaccard, contained, letters >= 0.85 ? letters : 0))
}

/**
 * Whether the entry's arranger is clearly someone else: both are known and
 * share no name word. "Ola Nordmann" and "Nordmann, Ola" agree.
 */
export function arrangerConflicts(ours: ReadonlyArray<string>, theirs: string | null): boolean {
  if (!theirs?.trim() || ours.length === 0) return false
  if (nameWords(theirs).length === 0) return false
  return !sharesNameWord(ours, theirs)
}

/** The words of a name worth comparing: 3+ letters, normalized. */
function nameWords(name: string): string[] {
  return normalizeTitle(name).split(" ").filter((w) => w.length >= 3)
}

function sharesNameWord(ours: ReadonlyArray<string>, theirs: string): boolean {
  const theirWords = new Set(nameWords(theirs))
  return ours.some((name) => nameWords(name).some((w) => theirWords.has(w)))
}

/**
 * Whether the entry's arranger is known to be ours: both are known and share
 * a name word. An arranger missing on either side is not agreement.
 */
export function arrangerAgrees(ours: ReadonlyArray<string>, theirs: string | null): boolean {
  if (!theirs?.trim() || ours.length === 0) return false
  return sharesNameWord(ours, theirs)
}

/** One entry per externalId, the fields of every source for it combined. */
function dedupe(entries: ReadonlyArray<ArchiveEntry>): ArchiveEntry[] {
  const byId = new Map<string, ArchiveEntry>()
  for (const e of entries) {
    const seen = byId.get(e.externalId)
    byId.set(
      e.externalId,
      seen
        ? {
            externalId: e.externalId,
            // The portal's own title wins: it is what the director sees there.
            title: e.archiveNumber !== null ? e.title : seen.title,
            arranger: seen.arranger ?? e.arranger,
            archiveNumber: seen.archiveNumber ?? e.archiveNumber,
            fileCount: seen.fileCount ?? e.fileCount,
            noteSetId: seen.noteSetId ?? e.noteSetId,
          }
        : e,
    )
  }
  return [...byId.values()]
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

/** A note set the check looks at, as far as matching goes. */
export interface MatchSet {
  noteSetId: string
  title: string
  arranger: ReadonlyArray<string>
  externalId: string | null
}

/** What the check tells the client about one set's first upload. */
export interface SetMatch {
  noteSetId: string
  /** Entries the director chooses between (or a new one), best first. */
  candidates: ArchiveEntry[]
  /**
   * The choice shown as selected: the best candidate's `externalId`, or null
   * for a new entry when that candidate's arranger is clearly someone else
   * (another arrangement should not be one click away).
   */
  suggested: string | null
  /**
   * Another set in the same upload run with the same title and the same
   * arranger: this set goes into whatever entry that one ends up in, so the two halves of a song
   * uploaded together still make one entry.
   */
  sameAs: string | null
}

/**
 * Match every set that has no entry yet. Sets are in upload order; a set with
 * the same title and arranger as an earlier one in the run follows it
 * (`sameAs`). An entry a set itself made is never offered to it. Nothing is
 * added to an existing entry without asking. Sets with nothing to offer are
 * left out.
 */
export function planEntryMatches(
  sets: ReadonlyArray<MatchSet>,
  entries: ReadonlyArray<ArchiveEntry>,
): SetMatch[] {
  const out: SetMatch[] = []
  const firstByTitle = new Map<string, MatchSet>()
  for (const set of sets) {
    if (set.externalId) continue
    const title = normalizeTitle(set.title)
    const first = title ? firstByTitle.get(title) : undefined
    if (first && arrangerAgrees(set.arranger, first.arranger.join(", ") || null)) {
      out.push({ noteSetId: set.noteSetId, candidates: [], suggested: null, sameAs: first.noteSetId })
      continue
    }
    if (title && !first) firstByTitle.set(title, set)

    const candidates = matchEntries(
      set,
      entries.filter((e) => e.noteSetId !== set.noteSetId),
    )
    if (candidates.length === 0) continue
    const [best] = candidates
    const suggested = arrangerConflicts(set.arranger, best.arranger) ? null : best.externalId
    out.push({ noteSetId: set.noteSetId, candidates, suggested, sameAs: null })
  }
  return out
}
