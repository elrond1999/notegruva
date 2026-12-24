/**
 * The write behind page review (lib/page-verdict.ts): give one page of a set
 * its verdict, or take it away.
 */
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { and, asc, eq, gte, inArray, isNotNull } from "drizzle-orm"
import { duplicateRoot, verdictColumns, type PageVerdict } from "@/lib/page-verdict"

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export class PageNotInSetError extends Error {
  constructor() {
    super("Siden finnes ikke i notesettet")
  }
}

/**
 * Set the page's verdict (null clears it). Only a page of the given set, so a
 * stale client cannot touch another set's pages. An older version of a page
 * (a duplicate) can be approved or ignored but never marked for rescan: it is
 * not what the set has. Approving is one version per page: it takes the
 * approval and the rescan mark off every other version (`clearOtherVersions`).
 * Ignoring touches this one version only: when it is the version the set
 * uses, another takes its place (`keepPageInSet`), preferably `useInstead`.
 * Returns which marks changed, so the caller knows what to refresh.
 */
export async function setPageVerdict(input: {
  noteSetId: string
  fileId: string
  verdict: PageVerdict | null
  by: string | null
  useInstead?: string
}): Promise<{ ignoredChanged: boolean; rescanChanged: boolean }> {
  const current = await db.query.files.findFirst({
    where: and(eq(files.id, input.fileId), eq(files.noteSetId, input.noteSetId)),
    columns: {
      duplicateOfId: true,
      ignoredAt: true,
      rescanRequestedAt: true,
      rescanRequestedBy: true,
      pageApprovedAt: true,
      pageApprovedBy: true,
    },
  })
  if (!current) throw new PageNotInSetError()
  if (input.verdict === "rescan" && current.duplicateOfId) {
    return { ignoredChanged: false, rescanChanged: false }
  }

  const next = verdictColumns(input.verdict, current, input.by, new Date())
  const ignoredChanged = (current.ignoredAt === null) !== (next.ignoredAt === null)
  let rescanChanged = (current.rescanRequestedAt === null) !== (next.rescanRequestedAt === null)
  await db.transaction(async (tx) => {
    await tx
      .update(files)
      // updated_at moves only when the page enters or leaves the set: a
      // verdict alone is not a change to the page.
      .set(ignoredChanged ? { ...next, ignoredSource: "manual", updatedAt: new Date() } : next)
      .where(eq(files.id, input.fileId))
    if (ignoredChanged) await keepPageInSet(tx, input.fileId, input.useInstead)
    // One approved version per page, and a rescan mark is on the whole page:
    // either way no other version keeps its approval.
    if (input.verdict === "approved" || input.verdict === "rescan") {
      const rescanCleared = await clearOtherVersions(tx, input.fileId, input.verdict === "approved")
      if (rescanCleared) rescanChanged = true
    }
  })
  return { ignoredChanged, rescanChanged }
}

/** All the versions of `fileId`'s page, oldest first, and the one the set uses. */
async function loadVersions(tx: Tx, fileId: string) {
  const row = await tx.query.files.findFirst({
    where: eq(files.id, fileId),
    columns: { noteSetId: true },
  })
  if (!row?.noteSetId) return null
  const rows = await tx.query.files.findMany({
    where: eq(files.noteSetId, row.noteSetId),
    columns: { id: true, duplicateOfId: true, ignoredAt: true },
    orderBy: asc(files.createdAt),
  })
  const parents = new Map(rows.map((r) => [r.id, r.duplicateOfId]))
  const rootOf = (id: string) => duplicateRoot(id, (at) => parents.get(at))
  const rootId = rootOf(fileId)
  return { rootId, versions: rows.filter((r) => rootOf(r.id) === rootId) }
}

/**
 * Take the approval off every other version of `fileId`'s page, and with
 * `rescanToo` (the page now has its approved version) the rescan mark as well.
 * An ignored version stays ignored. Returns whether a rescan mark went.
 */
async function clearOtherVersions(tx: Tx, fileId: string, rescanToo: boolean): Promise<boolean> {
  const group = await loadVersions(tx, fileId)
  const others = group?.versions.map((f) => f.id).filter((id) => id !== fileId) ?? []
  if (others.length === 0) return false
  await tx
    .update(files)
    .set({ pageApprovedAt: null, pageApprovedBy: null })
    .where(and(inArray(files.id, others), isNotNull(files.pageApprovedAt)))
  if (!rescanToo) return false
  const cleared = await tx
    .update(files)
    .set({ rescanRequestedAt: null, rescanRequestedBy: null })
    .where(and(inArray(files.id, others), isNotNull(files.rescanRequestedAt)))
    .returning({ id: files.id })
  return cleared.length > 0
}

/**
 * A page is in the set through the version with no `duplicate_of_id`, so an
 * ignored one would take every other version out with it. Hand its place to a
 * version that is not ignored: `preferred`, else `fileId` itself (just included
 * again), else the oldest. Nothing happens when all versions are ignored.
 */
export async function keepPageInSet(tx: Tx, fileId: string, preferred?: string): Promise<void> {
  const group = await loadVersions(tx, fileId)
  if (!group) return
  const { rootId, versions } = group
  if (versions.find((f) => f.id === rootId)?.ignoredAt == null) return
  const live = versions.filter((f) => f.ignoredAt == null)
  const next = live.find((f) => f.id === preferred) ?? live.find((f) => f.id === fileId) ?? live[0]
  if (next) await promoteVersion(tx, next.id, rootId, { picked: next.id === preferred })
}

/**
 * Make `keepId` the version its set uses, in place of `demoteId`'s page's
 * current one: it takes over the voice, category, position and cover, and every
 * other version now points straight at it and loses its approval: what was
 * approved is no longer what the set has. A stale `demoteId` still finds the
 * current version, so a group never ends up with two. A new analysis keeps the
 * version in use (`files.version_picked_at`), unless it is only here because
 * the one before it was ignored (`picked: false`).
 */
export async function promoteVersion(
  tx: Tx,
  keepId: string,
  demoteId: string,
  { picked = true }: { picked?: boolean } = {},
): Promise<void> {
  const group = await loadVersions(tx, demoteId)
  if (!group || group.rootId === keepId) return
  // Only a live version of this page can stand for it. A stale client can ask
  // for one that was ignored or unlinked since; the page then stays as it is.
  const keep = group.versions.find((f) => f.id === keepId)
  if (!keep || keep.ignoredAt != null) return
  const current = await tx.query.files.findFirst({ where: eq(files.id, group.rootId) })
  if (!current) return

  const now = new Date()
  await tx
    .update(files)
    .set({
      duplicateOfId: null,
      // In use again by a person's choice: if dedupe replaces it once more,
      // it hands over what it has by then (run-dedupe.ts).
      handedOverToId: null,
      pageCategory: current.pageCategory,
      pageCategorySource: current.pageCategorySource,
      // Goes with the category: a page taken off its voice stays so, counted
      // from the same moment (lib/voice-unassigned.ts).
      voiceUnassignedAt: current.voiceUnassignedAt,
      assignedInstrument: current.assignedInstrument,
      assignedInstrumentSource: current.assignedInstrumentSource,
      sortOrder: current.sortOrder,
      versionPickedAt: picked ? now : null,
      updatedAt: now,
    })
    .where(eq(files.id, keepId))
  const others = group.versions.map((f) => f.id).filter((id) => id !== keepId)
  await tx
    .update(files)
    .set({ duplicateOfId: keepId, pageApprovedAt: null, pageApprovedBy: null, versionPickedAt: null, updatedAt: now })
    .where(inArray(files.id, others))
  // A person chose a copy that was already there over a page marked "Trenger
  // ny skann": the mark is spent. Left on the demoted page, the next re-run
  // would put that page back in use, since only a scan made after the mark
  // may replace it (lib/later-scan.ts). A mark older than the kept copy
  // stays: it is what keeps that newer scan in use on a re-run.
  const kept = await tx.query.files.findFirst({ where: eq(files.id, keepId), columns: { createdAt: true } })
  if (kept) {
    await tx
      .update(files)
      .set({ rescanRequestedAt: null, rescanRequestedBy: null })
      .where(and(inArray(files.id, others), gte(files.rescanRequestedAt, kept.createdAt)))
  }
  await tx
    .update(noteSets)
    .set({ coverFileId: keepId })
    .where(eq(noteSets.coverFileId, current.id))
}
