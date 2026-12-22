import type { FileStageName, PageCleanStatus, PageEntry } from "@/app/_components/types"
import type { FinishedPage, PageProgress } from "@/lib/note-set-progress"

/**
 * The rules of the set's page's one polling loop (docs/spec/processing-pipeline.md,
 * *Client safe-to-leave contract*). Every tick costs the `web` machine a
 * request, so the loop asks little and rarely: fast while a member is likely
 * watching closely, slow once a job has run a while, nothing in a hidden tab.
 */

export const PROGRESS_FAST_MS = 3_000
export const PROGRESS_SLOW_MS = 10_000
/** How long the loop keeps the fast pace after it starts. */
export const PROGRESS_FAST_FOR_MS = 60_000
/**
 * A set with no pages at all that says it is reading pages is either brand new
 * or waiting for an upload's first page. Ask this many times, then stop.
 */
export const EMPTY_SET_TICKS = 6

const TERMINAL_PIPELINE = new Set(["done", "failed"])

export function isTerminalPipeline(status: string | null | undefined): boolean {
  return status != null && TERMINAL_PIPELINE.has(status)
}

/** Wait before the next tick, from how long the loop has run. */
export function progressDelay(elapsedMs: number): number {
  return elapsedMs < PROGRESS_FAST_FOR_MS ? PROGRESS_FAST_MS : PROGRESS_SLOW_MS
}

export function isFinished(status: PageCleanStatus): boolean {
  return status === "done" || status === "failed"
}

/** The tracked pages the tab still waits for. Upload placeholders have no row yet. */
export function pagesToAsk(pages: PageEntry[]): string[] {
  return pages.filter((p) => !isFinished(p.cleanStatus) && !p.id.startsWith("tmp-")).map((p) => p.id)
}

export type RefreshReason = "pages" | "phase"

/**
 * Whether the page must be rendered again on the server, which is the
 * expensive request: only when pages were added or removed (a PDF split, an
 * upload from another tab, a move) or the set moved to another phase. While
 * this tab uploads, its own new pages arrive through the upload, so a count
 * change then is not a reason. A set that has a result shows that one until
 * the new one is stored, so its phases change nothing on the page but the
 * step, which the answer itself carries.
 */
export function refreshReason(input: {
  knownPageCount: number
  serverPageCount: number
  uploading: boolean
  lastPhase: string | null
  phase: string
  hasResult: boolean
}): RefreshReason | null {
  if (!input.uploading && input.serverPageCount !== input.knownPageCount) return "pages"
  if (input.hasResult) return null
  if (input.lastPhase != null && input.phase !== input.lastPhase && !isTerminalPipeline(input.phase)) {
    return "phase"
  }
  return null
}

const CLEAN_STATUS: Record<string, PageCleanStatus> = {
  done: "done",
  failed: "failed",
  processing: "cleaning",
  pending: "queued",
}

const STAGES = new Set<string>(["clean", "orient", "extract"])

function toStage(value: string | null): FileStageName | null {
  return value != null && STAGES.has(value) ? (value as FileStageName) : null
}

function isFinishedPage(fresh: PageProgress | FinishedPage): fresh is FinishedPage {
  return fresh.status === "done" || fresh.status === "failed"
}

/** A tracked page with what the server answered about it. */
export function applyProgress(page: PageEntry, fresh: PageProgress | FinishedPage): PageEntry {
  const cleanStatus = CLEAN_STATUS[fresh.status] ?? page.cleanStatus
  if (!isFinishedPage(fresh)) {
    return { ...page, cleanStatus, activeStage: toStage(fresh.activeStage) }
  }
  return {
    ...page,
    cleanStatus,
    activeStage: null,
    analysis: fresh.status === "done" ? (fresh.cleanAnalysis as PageEntry["analysis"]) : page.analysis,
    errorMessage: fresh.status === "failed" ? (fresh.errorMessage ?? "Ukjent feil") : page.errorMessage,
    duplicateOfId: fresh.duplicateOfId,
    ignoredAt: fresh.ignoredAt,
    rescanRequestedAt: fresh.rescanRequestedAt,
    pageApprovedAt: fresh.pageApprovedAt,
    hasOriginal: fresh.hasOriginal,
    scanCut: fresh.scanCut,
    extract: fresh.extract as PageEntry["extract"],
    pageCategory: fresh.pageCategory,
    pageCategorySource: fresh.pageCategorySource,
    assignedInstrument: fresh.assignedInstrument as PageEntry["assignedInstrument"],
    assignedInstrumentSource: fresh.assignedInstrumentSource,
    updatedAt: fresh.updatedAt ?? page.updatedAt,
    images: fresh.images ?? page.images,
  }
}

/**
 * Line up the pages the tab tracks with the page as the server last rendered
 * it. The tab's copy wins over the server's in the page (it is newer while a
 * page is read), so a finished copy has to go once the server has its own
 * finished copy: that one carries what analysis wrote since (duplicates,
 * voices). And a page the server shows still being read, which the tab does
 * not track yet (a PDF split that landed more pages), is tracked from now on.
 * Returns the same array when nothing changes.
 */
export function syncTrackedPages(tracked: PageEntry[], server: PageEntry[]): PageEntry[] {
  const serverById = new Map(server.map((p) => [p.id, p]))
  const trackedIds = new Set(tracked.map((p) => p.id))
  const kept = tracked.filter((p) => {
    const onServer = serverById.get(p.id)
    return !(onServer && isFinished(onServer.cleanStatus) && isFinished(p.cleanStatus))
  })
  const added = server.filter((p) => !trackedIds.has(p.id) && !isFinished(p.cleanStatus))
  if (kept.length === tracked.length && added.length === 0) return tracked
  return [...kept, ...added]
}
