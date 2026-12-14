import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import { and, count, eq, inArray } from "drizzle-orm"
import { extractForBrowser } from "@/lib/stored-extract"
import { hasLiveOriginal } from "@/lib/original-scan"
import { pageImageLinks } from "@/lib/page-image-links"
import type { PageImageLinks } from "@/lib/file-image"

/**
 * What the set's page polls while pages are read or the set is analysed
 * (docs/spec/processing-pipeline.md, *Client safe-to-leave contract*). Every
 * tick runs on the `web` machine's one shared vCPU, so the answer is kept
 * small: a page that is still being read gets its status only, and a page that
 * has finished gets its full row once (the browser stops asking about it).
 */

export type FileRunStatus = "pending" | "processing" | "done" | "failed"

/** A page that is still being read. */
export interface PageProgress {
  id: string
  status: "pending" | "processing"
  activeStage: string | null
}

/** A page that has finished: the full row, as the page's own data has it. */
export interface FinishedPage {
  id: string
  status: "done" | "failed"
  activeStage: null
  cleanAnalysis: unknown
  errorMessage: string | null
  duplicateOfId: string | null
  ignoredAt: string | null
  extract: unknown
  pageCategory: "overview" | "instrument" | "cover" | "score" | null
  pageCategorySource: "auto" | "manual" | null
  assignedInstrument: unknown
  assignedInstrumentSource: "auto" | "manual" | null
  rescanRequestedAt: string | null
  scanCut: unknown
  pageApprovedAt: string | null
  hasOriginal: boolean
  updatedAt: number | null
  images?: PageImageLinks
}

export interface NoteSetProgress {
  pipelineStatus: string
  title: string | null
  composer: string[] | null
  lyricist: string[] | null
  arranger: string[] | null
  recordingArtist: string[] | null
  metadata: Record<string, string> | null
  /** Every file row of the set, as the set's page lists them. A change means new pages landed. */
  pageCount: number
  pages: Array<PageProgress | FinishedPage>
}

/** At most this many pages per question; the page asks about the rest on the next tick. */
export const MAX_PROGRESS_IDS = 500

function isFinished(status: FileRunStatus): status is "done" | "failed" {
  return status === "done" || status === "failed"
}

/** Read the progress of a set the caller has access to (`orgId` checked by the caller). */
export async function readNoteSetProgress(
  noteSetId: string,
  orgId: string,
  ids: string[],
): Promise<NoteSetProgress> {
  const asked = ids.slice(0, MAX_PROGRESS_IDS)
  const [set, [{ n: pageCount }], pages] = await Promise.all([
    db.query.noteSets.findFirst({
      where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
      columns: {
        pipelineStatus: true,
        title: true,
        composer: true,
        lyricist: true,
        arranger: true,
        recordingArtist: true,
        metadata: true,
      },
    }),
    db.select({ n: count() }).from(files).where(eq(files.noteSetId, noteSetId)),
    readPages(noteSetId, asked),
  ])
  return {
    pipelineStatus: set?.pipelineStatus ?? "file_processing",
    title: set?.title ?? null,
    composer: set?.composer ?? null,
    lyricist: set?.lyricist ?? null,
    arranger: set?.arranger ?? null,
    recordingArtist: set?.recordingArtist ?? null,
    metadata: (set?.metadata as Record<string, string>) ?? null,
    pageCount,
    pages,
  }
}

async function readPages(
  noteSetId: string,
  ids: string[],
): Promise<Array<PageProgress | FinishedPage>> {
  if (ids.length === 0) return []
  // Scope to the set so a client can't probe files in another org.
  const light = await db
    .select({ id: files.id, status: files.status })
    .from(files)
    .where(and(inArray(files.id, ids), eq(files.noteSetId, noteSetId)))

  const running = light.filter((r) => !isFinished(r.status)).map((r) => r.id)
  const finished = light.filter((r) => isFinished(r.status)).map((r) => r.id)

  const [activeRuns, full] = await Promise.all([
    running.length > 0
      ? db
          .select({ fileId: stageRuns.fileId, stage: stageRuns.stage })
          .from(stageRuns)
          .where(and(eq(stageRuns.status, "processing"), inArray(stageRuns.fileId, running)))
      : [],
    readFinishedPages(noteSetId, finished),
  ])
  const stageOf = new Map(activeRuns.map((r) => [r.fileId, r.stage]))

  const progress: PageProgress[] = light
    .filter((r): r is { id: string; status: "pending" | "processing" } => !isFinished(r.status))
    .map((r) => ({ id: r.id, status: r.status, activeStage: stageOf.get(r.id) ?? null }))
  return [...progress, ...full]
}

/** The full row of each finished page, with its signed image links. */
export async function readFinishedPages(noteSetId: string, ids: string[]): Promise<FinishedPage[]> {
  if (ids.length === 0) return []
  const [rows, extractRuns] = await Promise.all([
    db
      .select({
        id: files.id,
        status: files.status,
        cleanAnalysis: files.cleanAnalysis,
        errorMessage: files.errorMessage,
        duplicateOfId: files.duplicateOfId,
        ignoredAt: files.ignoredAt,
        pageCategory: files.pageCategory,
        pageCategorySource: files.pageCategorySource,
        assignedInstrument: files.assignedInstrument,
        assignedInstrumentSource: files.assignedInstrumentSource,
        rescanRequestedAt: files.rescanRequestedAt,
        pageApprovedAt: files.pageApprovedAt,
        originalExpiresAt: files.originalExpiresAt,
        scanCut: files.scanCut,
        updatedAt: files.updatedAt,
        previewBlobUrl: files.previewBlobUrl,
        displayBlobUrl: files.displayBlobUrl,
        cleanedBlobUrl: files.cleanedBlobUrl,
        rawBlobUrl: files.rawBlobUrl,
      })
      .from(files)
      .where(and(inArray(files.id, ids), eq(files.noteSetId, noteSetId))),
    db
      .select({ fileId: stageRuns.fileId, result: extractForBrowser })
      .from(stageRuns)
      .where(
        and(eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done"), inArray(stageRuns.fileId, ids)),
      ),
  ])
  const extractOf = new Map(extractRuns.map((r) => [r.fileId, r.result]))
  const images = await Promise.all(rows.map((r) => pageImageLinks(r, r.updatedAt?.getTime())))

  return rows.flatMap((r, i): FinishedPage[] => {
    if (!isFinished(r.status)) return []
    return [{
      id: r.id,
      status: r.status,
      activeStage: null,
      cleanAnalysis: r.cleanAnalysis,
      errorMessage: r.errorMessage,
      duplicateOfId: r.duplicateOfId,
      ignoredAt: r.ignoredAt?.toISOString() ?? null,
      extract: extractOf.get(r.id) ?? null,
      pageCategory: r.pageCategory,
      pageCategorySource: r.pageCategorySource,
      assignedInstrument: r.assignedInstrument,
      assignedInstrumentSource: r.assignedInstrumentSource,
      rescanRequestedAt: r.rescanRequestedAt?.toISOString() ?? null,
      scanCut: r.scanCut,
      pageApprovedAt: r.pageApprovedAt?.toISOString() ?? null,
      hasOriginal: hasLiveOriginal(r.originalExpiresAt),
      updatedAt: r.updatedAt?.getTime() ?? null,
      images: images[i],
    }]
  })
}
