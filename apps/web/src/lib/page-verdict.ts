/**
 * Page review (docs/use-cases.md, *Workflow* → *Page review*): a member looks
 * at each page once and gives it one verdict. **Godkjent** (the page is good),
 * **Trenger ny skann** (lib/rescan.ts) or **Ignorert** (not part of the set).
 * A page has at most one of them; giving one clears the others. No verdict
 * means nobody has looked yet.
 *
 * Pure: shared by the lightbox, the voice cards, the status line and the
 * write in lib/page-review.ts.
 */

export type PageVerdict = "approved" | "rescan" | "ignored"

/** The lightbox's keys, and the buttons that show them: Enter, N, I. (N for
 *  "ny skann", not S: W A S D move like the arrows there.) */
export type VerdictKey = "approve" | "rescan" | "ignore"

/** The three columns a verdict lives in, as the client sees them. */
export interface PageVerdictFields {
  ignoredAt?: string | null
  rescanRequestedAt?: string | null
  pageApprovedAt?: string | null
}

/** The page's verdict, or null when nobody has given one. Ignored wins, then
 *  rescan, so an old row with two marks still reads as one. */
export function pageVerdict(page: PageVerdictFields): PageVerdict | null {
  if (page.ignoredAt) return "ignored"
  if (page.rescanRequestedAt) return "rescan"
  if (page.pageApprovedAt) return "approved"
  return null
}

/** `page` with its verdict columns set as `verdict` would leave them: an
 *  optimistic copy for the client while the write is in flight. */
export function withPageVerdict<T extends PageVerdictFields>(page: T, verdict: PageVerdict | null): T {
  const now = new Date().toISOString()
  return {
    ...page,
    ignoredAt: verdict === "ignored" ? (page.ignoredAt ?? now) : null,
    rescanRequestedAt: verdict === "rescan" ? (page.rescanRequestedAt ?? now) : null,
    pageApprovedAt: verdict === "approved" ? (page.pageApprovedAt ?? now) : null,
  }
}

/**
 * The verdict a version of a page shows. *Trenger ny skann* is a mark on the
 * page, not on one scan of it: it lives on the version the set uses, and an
 * older version (a duplicate) shows it too, so N works the same on any of
 * them. A page has at most one approved version, the one in use (`isUsed`):
 * an approval left on another version does not count. Ignore stays with each
 * version.
 */
export function versionVerdict(
  own: PageVerdict | null,
  preferred: PageVerdict | null,
  isUsed: boolean,
): PageVerdict | null {
  const counted = own === "approved" && !isUsed ? null : own
  return counted ?? (preferred === "rescan" ? "rescan" : null)
}

const KEY_VERDICT: Record<VerdictKey, PageVerdict> = {
  approve: "approved",
  rescan: "rescan",
  ignore: "ignored",
}

/**
 * What a key does to the verdict: Enter, N and I each switch their mark on,
 * and pressed again take it off. Approve and rescan exist only in a set.
 * `undefined` means the key does nothing here.
 */
export function nextVerdict(
  key: VerdictKey,
  current: PageVerdict | null,
  opts: { inSet: boolean },
): PageVerdict | null | undefined {
  if (key !== "ignore" && !opts.inSet) return undefined
  const verdict = KEY_VERDICT[key]
  return current === verdict ? null : verdict
}

/**
 * Whether the review is done: no page is left without a verdict. "not-ready"
 * is a page still being processed, which cannot be reviewed, so it does not
 * keep the review open. The lightbox says "Alle sider er vurdert" then.
 */
export function reviewDone(verdicts: ReadonlyArray<PageVerdict | null | "not-ready">): boolean {
  return !verdicts.includes(null)
}

/**
 * How far the review in the lightbox has come, from each page's verdict (the
 * version the set uses): the thin strip along its top edge. Ignored pages are
 * out of the set and do not count; a page still being processed does.
 */
export function reviewProgress(
  verdicts: ReadonlyArray<PageVerdict | null | "not-ready">,
): PageReviewCounts {
  let total = 0
  let approved = 0
  let rescan = 0
  for (const v of verdicts) {
    if (v === "ignored") continue
    total++
    if (v === "approved") approved++
    if (v === "rescan") rescan++
  }
  return { total, approved, rescan }
}

/**
 * The version a duplicate finally points at. Rows written before voice dedupe
 * moved a page's duplicates along can link through several pages; all of them
 * are versions of one page. Stops at a loop.
 */
export function duplicateRoot(id: string, parentOf: (id: string) => string | null | undefined): string {
  const seen = new Set([id])
  let current = id
  for (let parent = parentOf(current); parent && !seen.has(parent); parent = parentOf(current)) {
    seen.add(parent)
    current = parent
  }
  return current
}

/** The columns as stored, for the write. */
export interface StoredVerdictColumns {
  ignoredAt: Date | null
  rescanRequestedAt: Date | null
  rescanRequestedBy: string | null
  pageApprovedAt: Date | null
  pageApprovedBy: string | null
}

/**
 * The columns to write for `verdict`, given what the page has now. Keeps the
 * first time and member of a mark the page already has (like
 * `setRescanRequested`), and clears the other two.
 */
export function verdictColumns(
  verdict: PageVerdict | null,
  current: StoredVerdictColumns,
  by: string | null,
  now: Date,
): StoredVerdictColumns {
  const keepRescan = verdict === "rescan" && current.rescanRequestedAt !== null
  const keepApproval = verdict === "approved" && current.pageApprovedAt !== null
  return {
    ignoredAt: verdict === "ignored" ? (current.ignoredAt ?? now) : null,
    rescanRequestedAt: verdict === "rescan" ? (current.rescanRequestedAt ?? now) : null,
    rescanRequestedBy: verdict === "rescan" ? (keepRescan ? current.rescanRequestedBy : by) : null,
    pageApprovedAt: verdict === "approved" ? (current.pageApprovedAt ?? now) : null,
    pageApprovedBy: verdict === "approved" ? (keepApproval ? current.pageApprovedBy : by) : null,
  }
}

export interface PageReviewCounts {
  /** Pages that count: not a duplicate, not ignored. */
  total: number
  approved: number
  rescan: number
}

/** How far the review of `pages` has come: "12 av 30 sider godkjent". The
 *  voice table's bar passes the pages in its voice rows, so a set whose
 *  voices are all approved reads as done. */
export function countPageReview(
  pages: ReadonlyArray<PageVerdictFields & { duplicateOfId?: string | null }>,
): PageReviewCounts {
  let total = 0
  let approved = 0
  let rescan = 0
  for (const p of pages) {
    if (p.duplicateOfId) continue
    const v = pageVerdict(p)
    if (v === "ignored") continue
    total++
    if (v === "approved") approved++
    if (v === "rescan") rescan++
  }
  return { total, approved, rescan }
}

/**
 * The two review facts a set's status needs (lib/note-set-status.ts), from
 * its pages: how many still wait for a verdict, and when a page was last
 * approved. The same rule as `unreviewedPagesSql` / `latestApprovalSql`
 * (lib/note-set-review-sql.ts) on the list pages: an ignored page, an older
 * version, the cover and the overview do not count, and a rescan mark counts
 * as a verdict.
 */
export function reviewFacts(
  pages: ReadonlyArray<PageVerdictFields & { duplicateOfId?: string | null; pageCategory?: string | null }>,
): { unreviewedPages: number; latestApprovalAt: Date | null } {
  let unreviewedPages = 0
  let latest: string | null = null
  for (const p of pages) {
    if (p.ignoredAt) continue
    if (p.pageApprovedAt && (latest === null || new Date(p.pageApprovedAt) > new Date(latest))) {
      latest = p.pageApprovedAt
    }
    if (p.duplicateOfId) continue
    if (p.pageCategory === "cover" || p.pageCategory === "overview") continue
    if (pageVerdict(p) === null) unreviewedPages++
  }
  return { unreviewedPages, latestApprovalAt: latest === null ? null : new Date(latest) }
}
