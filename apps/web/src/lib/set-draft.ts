/**
 * The copy of a note set that its analysis works on (docs/spec/
 * processing-pipeline.md, *Re-run entry points*: **A re-run works on a copy**).
 *
 * A re-run works the voices, the page types and the links between versions out
 * again from nothing. Done on the stored rows, that took the set away from
 * whoever was reviewing it until the run was over. So Phase 2 reads the pages
 * into a `SetDraft`, clears the automatic values there, and every step of it
 * (run-dedupe.ts, run-analyze.ts) reads and writes the draft. The stored rows
 * change once, at the end (`commitDraft`, lib/commit-draft.ts), together with
 * what a person did meanwhile (`mergeDraft`, lib/set-draft-merge.ts).
 */
import { and, asc, eq } from "drizzle-orm"
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { keptVersionIds } from "@/lib/later-scan"

/** What the analysis reads or writes of a page. */
export const DRAFT_COLUMNS = {
  id: files.id,
  status: files.status,
  originalName: files.originalName,
  sourceId: files.sourceId,
  sourcePageNumber: files.sourcePageNumber,
  sortOrder: files.sortOrder,
  createdAt: files.createdAt,
  cleanAnalysis: files.cleanAnalysis,
  scanCut: files.scanCut,
  pencilMarks: files.pencilMarks,
  duplicateOfId: files.duplicateOfId,
  handedOverToId: files.handedOverToId,
  versionPickedAt: files.versionPickedAt,
  ignoredAt: files.ignoredAt,
  ignoredSource: files.ignoredSource,
  pageCategory: files.pageCategory,
  pageCategorySource: files.pageCategorySource,
  voiceUnassignedAt: files.voiceUnassignedAt,
  assignedInstrument: files.assignedInstrument,
  assignedInstrumentSource: files.assignedInstrumentSource,
  rescanRequestedAt: files.rescanRequestedAt,
  pageApprovedAt: files.pageApprovedAt,
}

export type DraftPage = Pick<typeof files.$inferSelect, keyof typeof DRAFT_COLUMNS>

export interface SetDraft {
  noteSetId: string
  orgId: string
  /** The set's pages as this run has them so far, by id. Written by the run. */
  pages: Map<string, DraftPage>
  /** The same pages as they were stored when the run began. */
  read: ReadonlyMap<string, Readonly<DraftPage>>
  /** The set itself when the run began. */
  set: {
    coverFileId: string | null
    storageMode: "local" | "remote"
    splitDismissed: boolean
    /** An edition of the song was split from this set before (lib/edition-split.ts). */
    editionSplitOff: boolean
  }
}

/**
 * Clear what an earlier analysis set on the pages, so this one starts fresh.
 * What a person set stays, and so does everything on a page a person ignored:
 * it keeps its voice, so it stays at its place.
 *
 * The links between versions go too, but for one kind (`keptVersionIds`): a
 * copy that was already a version of a page when a person marked that page, as
 * needing a new scan or as off its voice. The pipeline cannot be trusted to
 * find such a copy again as the older version: it could come back as a page of
 * its own, or as the version in use. `run-dedupe.ts` leaves a copy that still
 * has a link out of the stage.
 */
export function clearAutomaticValues(pages: ReadonlyMap<string, DraftPage>): void {
  const kept = new Set(keptVersionIds([...pages.values()]))
  for (const page of pages.values()) {
    if (!kept.has(page.id)) page.duplicateOfId = null
    if (page.ignoredAt !== null && page.ignoredSource === "manual") continue
    if (page.pageCategorySource !== "manual") {
      page.pageCategory = null
      page.pageCategorySource = null
    }
    if (page.assignedInstrumentSource !== "manual") clearVoice(page)
  }
}

export function clearVoice(page: DraftPage): void {
  page.assignedInstrument = null
  page.assignedInstrumentSource = null
}

/** A draft of `pages` as stored, with the automatic values cleared. */
export function draftOf(
  noteSetId: string,
  orgId: string,
  stored: readonly DraftPage[],
  set: SetDraft["set"] = { coverFileId: null, storageMode: "remote", splitDismissed: false, editionSplitOff: false },
): SetDraft {
  const pages = new Map(stored.map((page) => [page.id, structuredClone(page)]))
  clearAutomaticValues(pages)
  return { noteSetId, orgId, pages, read: new Map(stored.map((page) => [page.id, page])), set }
}

/** Read the set into a draft. Throws when the set is gone. */
export async function loadSetDraft(noteSetId: string, orgId: string): Promise<SetDraft> {
  const [set, pages, edition] = await Promise.all([
    db.query.noteSets.findFirst({
      where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
      columns: { coverFileId: true, storageMode: true, splitSuggestionDismissedAt: true },
    }),
    db
      .select(DRAFT_COLUMNS)
      .from(files)
      .where(eq(files.noteSetId, noteSetId))
      .orderBy(asc(files.sortOrder), asc(files.createdAt), asc(files.id)),
    db.query.noteSets.findFirst({ where: eq(noteSets.editionOfNoteSetId, noteSetId), columns: { id: true } }),
  ])
  if (!set) throw new Error("the note set is gone")
  return draftOf(noteSetId, orgId, pages, {
    coverFileId: set.coverFileId,
    storageMode: set.storageMode,
    splitDismissed: set.splitSuggestionDismissedAt !== null,
    editionSplitOff: edition !== undefined,
  })
}

/**
 * The pages in the set's order as the run has it so far: a new scan has taken
 * the place of the page it replaced by the time the pages are analyzed. Ties
 * (which page is the cover) go to the first one.
 */
function inOrder(draft: SetDraft): DraftPage[] {
  return [...draft.pages.values()].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
}

/** The pages that finished Phase 1: the ones there is something to analyze on. */
export function donePages(draft: SetDraft): DraftPage[] {
  return inOrder(draft).filter((page) => page.status === "done")
}

/** The pages the set shows: not an older version, not ignored. */
export function pagesInUse(draft: SetDraft): DraftPage[] {
  return inOrder(draft).filter((page) => page.duplicateOfId === null && page.ignoredAt === null)
}

/**
 * Make the page an older version of `inUseId`. Its own older versions move
 * along, so every version of a page points straight at the one in use. An
 * older version is never the approved one (lib/page-verdict.ts): the scan that
 * takes its place has not been looked at.
 */
export function linkVersion(draft: SetDraft, fileId: string, inUseId: string): void {
  for (const page of draft.pages.values()) {
    if (page.id !== fileId && page.duplicateOfId !== fileId) continue
    page.duplicateOfId = inUseId
    page.pageApprovedAt = null
  }
}
