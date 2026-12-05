/**
 * Only a later scan takes the place of a page a person marked
 * (docs/spec.md, *Dedupe*).
 *
 * Two marks say something about the page, not about one scan of it:
 * - *Trenger ny skann* (`files.rescan_requested_at`, lib/rescan.ts), and
 * - off its voice (`files.voice_unassigned_at`, lib/voice-unassigned.ts).
 *
 * For both, a copy of the page that was already there stays an older version
 * of it, and a scan made afterwards becomes the version in use. A re-run
 * works the duplicate links out again, so "was already there" can only be
 * told by time: the mark's stamp against each copy's `created_at`. Two places
 * use it: the reset before a re-run keeps the links of the copies that were
 * there (`keptVersionIds`), and both passes that pair scans, the dedupe stage
 * (run-dedupe.ts) and voice dedupe (run-analyze.ts), let only a scan made
 * afterwards take the page's place (`settleMarkedPages`).
 * Pure, so the rules are tested without a database.
 */
import { offVoiceAtMs } from "@/lib/voice-unassigned"

interface MarkFields {
  pageCategory: "overview" | "instrument" | "cover" | "score" | null
  pageCategorySource: "auto" | "manual" | null
  voiceUnassignedAt: Date | null
  rescanRequestedAt: Date | null
  createdAt: Date
}

/** When a person last marked the page (see above), or null when it has no mark. */
export function markedAtMs(page: MarkFields): number | null {
  const offVoice = offVoiceAtMs(page)
  const rescan = page.rescanRequestedAt?.getTime() ?? null
  if (offVoice === null || rescan === null) return offVoice ?? rescan
  return Math.max(offVoice, rescan)
}

interface VersionRow extends MarkFields {
  id: string
  duplicateOfId: string | null
}

/**
 * The duplicate links a re-run keeps, where it clears all others: copies that
 * were already versions of a page when a person marked that page.
 *
 * The pipeline cannot be trusted to find these again. The dedupe stage only
 * matches near-identical scans. Voice dedupe, which matches the rest, does
 * not see a page with no voice, and pairs a flagged page with its older copy
 * only while both are read as the same voice. A copy made after the mark is not
 * kept: it is a new scan, to be read again.
 */
export function keptVersionIds(rows: ReadonlyArray<VersionRow>): string[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  return rows.flatMap((r) => {
    const page = r.duplicateOfId ? byId.get(r.duplicateOfId) : undefined
    // Only a link straight to the page in use, never one into a chain.
    const at = page && page.duplicateOfId === null ? markedAtMs(page) : null
    return at !== null && r.createdAt.getTime() <= at ? [r.id] : []
  })
}

/** One copy (scan) of a page, as dedupe sees it. */
export interface PageCopy {
  fileId: string
  createdAtMs: number
  /** `markedAtMs` of the copy. */
  markedAtMs: number | null
  /** A member ignored this copy, so it never stands for the page. */
  ignoredByHand: boolean
}

export interface MarkedPagePick {
  /** The copy the set uses. */
  canonicalId: string
  /**
   * The marked copy whose place a newer scan takes, or null when the marked
   * page itself stays in use.
   */
  replacesId: string | null
}

/**
 * Which copy of a page the set uses when a person marked the page.
 * `copies` are all copies of one page in dedupe's order, best first.
 *
 * The first scan made after the (latest) mark wins. With no such scan the
 * marked page stays, also over an approved or a better-read older copy:
 * those were there when the person spoke. Null when no copy that counts has
 * a mark, and dedupe's own pick stands.
 */
export function pickAfterMark(copies: ReadonlyArray<PageCopy>): MarkedPagePick | null {
  const live = copies.filter((c) => !c.ignoredByHand)
  const marked = live.flatMap((c) => (c.markedAtMs === null ? [] : [{ fileId: c.fileId, at: c.markedAtMs }]))
  if (marked.length === 0) return null
  // The latest mark speaks for the page; the first copy wins a tie.
  const holder = marked.reduce((latest, c) => (c.at > latest.at ? c : latest))
  const newer = live.find((c) => c.markedAtMs === null && c.createdAtMs > holder.at)
  return newer
    ? { canonicalId: newer.fileId, replacesId: holder.fileId }
    : { canonicalId: holder.fileId, replacesId: null }
}

interface DuplicateLink {
  fileId: string
  duplicateOfId: string
}

/**
 * Apply `pickAfterMark` to what the dedupe stage or voice dedupe found. Each
 * page comes as a star: every duplicate points at the first copy in its input
 * order. Where the rule picks another copy, the star is turned to point at
 * that one.
 *
 * `decided` holds every page the rule decided: the copy now in use, mapped to
 * the marked page whose place it takes (null when the marked page itself
 * stays in use).
 */
export function settleMarkedPages<P extends DuplicateLink>(
  duplicates: ReadonlyArray<P>,
  copyOf: (fileId: string) => PageCopy | undefined,
): { duplicates: P[]; decided: Map<string, string | null> } {
  const pages = new Map<string, P[]>()
  for (const d of duplicates) pages.set(d.duplicateOfId, [...(pages.get(d.duplicateOfId) ?? []), d])

  const settled: P[] = []
  const decided = new Map<string, string | null>()
  for (const [stagePick, links] of pages) {
    const copies = [stagePick, ...links.map((l) => l.fileId)].flatMap((id) => copyOf(id) ?? [])
    const pick = pickAfterMark(copies)
    if (pick) decided.set(pick.canonicalId, pick.replacesId)
    const own = pick ? links.find((l) => l.fileId === pick.canonicalId) : undefined
    if (!pick || !own) {
      settled.push(...links)
      continue
    }
    // The stage's pick becomes a duplicate too, with the scores of its own pair.
    for (const link of links) {
      settled.push(
        link === own
          ? { ...own, fileId: stagePick, duplicateOfId: pick.canonicalId }
          : { ...link, duplicateOfId: pick.canonicalId },
      )
    }
  }
  return { duplicates: settled, decided }
}
