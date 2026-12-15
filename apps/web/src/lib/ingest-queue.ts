import { db, rowsOf } from "@/db/index"
import { files, stageRuns } from "@/db/schema"
import type { BlobStorage } from "@/lib/storage"
import { preparePageAndStore, processAndStore, processExtractOnly } from "@/lib/process-and-store"
import { readStartTime } from "@/lib/image-edits"
import { extractSourcePage, recoverScannerPage } from "@/lib/source-cache"
import { firstClaimRow, wholePdfPage } from "@/lib/claim-row"
import type { ClaimedFile } from "@/lib/claim-row"
import { pipeline } from "@notegruva/core/pipeline"
import { recordTiming, timed } from "@notegruva/telemetry"
import { logger } from "@/lib/log"
import { withNoteSetFeature } from "@/lib/org-features"
import { countDrain, countPageProcessed, machineInfo } from "@/lib/metrics/machine"
import { startPageHeadroom } from "@/lib/metrics/headroom"
import { isShuttingDown, onShutdown } from "@/lib/shutdown"
import { notePageDone } from "@/lib/process-busy"
import { and, eq, gte, inArray, sql } from "drizzle-orm"

const log = logger("ingest")

export type { ClaimedFile } from "@/lib/claim-row"

/**
 * Pull-queue drain primitives shared by the server-side kick (`lib/ingest-kick.ts`,
 * the dev in-process drain) and the per-machine claim endpoint
 * (`/api/ingest/claim`). Any number of machines
 * can drain one note set's pending files concurrently: each atomically claims
 * one file at a time (`FOR UPDATE SKIP LOCKED`) and processes it, so the shared
 * queue self-balances the high-variance OCR tail rather than statically
 * partitioning pages across machines. See docs/flyio-ingestion-autoscale.md.
 */

/** Default files processed concurrently per machine — keeps the OCR cores fed. */
const OCR_CONCURRENCY = Number(process.env.OCR_CONCURRENCY) || 4

/**
 * How long a file may sit in `processing` before a sibling worker may reclaim
 * it. Must exceed worst-case single-file extract (OCR 4.5–21s/page × upscale
 * passes + retries); 5 min is safe headroom. A still-alive worker running past
 * this can have its file re-claimed — acceptable because the extract path is
 * idempotent (last-write-wins on blobs + stage_runs by fileId): cost is wasted
 * work, never corruption.
 */
export const CLAIM_VISIBILITY_TIMEOUT = Number(process.env.CLAIM_VISIBILITY_TIMEOUT) || 300

/**
 * How many times a worker may die while holding one page (its claim goes
 * stale and another worker takes the page over) before the page is failed
 * instead of handed out again. A page that needs more memory than a worker has
 * otherwise kills every worker that takes it, with no end: on 2026-11-09 one
 * page killed 4 fresh 8 GB workers and finished on its 5th try. A page handed
 * back on a deploy does not count (`releaseClaims` puts it back `pending`).
 */
export const MAX_PAGE_CRASHES = Number(process.env.MAX_PAGE_CRASHES) || 4

/** Shown on the failed page; the operator gets an alert with the page ids. */
export const PAGE_CRASH_MESSAGE = `Behandlingen av siden stoppet ${MAX_PAGE_CRASHES} ganger uten å bli ferdig`

/**
 * Fail the note set's pages whose worker has now died with them
 * MAX_PAGE_CRASHES times: stale again after MAX_PAGE_CRASHES - 1 take-overs.
 * Their file stages still `processing` fail too, so the page stops showing as
 * running. Runs before every claim, so such a page is failed instead of handed
 * out again, and the drain and the ready-check go on without it.
 */
async function failCrashingPages(noteSetId: string, visibilityTimeoutSec: number): Promise<void> {
  const failed = await db
    .update(files)
    .set({ status: "failed", claimedAt: null, errorMessage: PAGE_CRASH_MESSAGE, updatedAt: new Date() })
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        eq(files.status, "processing"),
        gte(files.staleClaims, MAX_PAGE_CRASHES - 1),
        sql`COALESCE(${files.claimedAt}, ${files.updatedAt}) < now() - make_interval(secs => ${visibilityTimeoutSec})`,
      ),
    )
    .returning({ id: files.id })
  if (failed.length === 0) return
  const fileIds = failed.map((f) => f.id)
  await db
    .update(stageRuns)
    .set({ status: "failed", error: PAGE_CRASH_MESSAGE, updatedAt: new Date() })
    .where(and(inArray(stageRuns.fileId, fileIds), eq(stageRuns.status, "processing")))
  // One Sentry issue for every such page, counted, like "page failed in drain".
  log.error("page failed: its worker died with it repeatedly", undefined, {
    fileIds,
    noteSetId,
    crashes: MAX_PAGE_CRASHES,
  })
}

/**
 * Atomically claim the next processable file for a note set. A single
 * `WITH next AS (SELECT … FOR UPDATE SKIP LOCKED) UPDATE …` guarantees two
 * concurrent claimers never grab the same row, and the `OR (processing AND
 * claimed_at < now() - timeout)` clause folds the stale-claim sweep into the
 * same query so crashed workers' files return to the queue. A `processing`
 * row with no claim (left by re-extract runs before 2026-11-03, which hid
 * their pages from the queue) goes stale by `updated_at` instead. Taking over
 * a stale claim counts in `stale_claims` and is reported (warn, so Sentry), and
 * a page at MAX_PAGE_CRASHES is failed first (`failCrashingPages`) and never
 * claimed. Returns null when nothing is claimable.
 */
export async function claimNextFile(
  noteSetId: string,
  visibilityTimeoutSec: number = CLAIM_VISIBILITY_TIMEOUT,
): Promise<ClaimedFile | null> {
  await failCrashingPages(noteSetId, visibilityTimeoutSec)
  // `next` picks and locks the row and keeps whether it was a stale
  // `processing` claim (a take-over), which the UPDATE alone cannot return.
  const result = await db.execute(sql`
    WITH next AS (
      SELECT id, status = 'processing' AS taken_over FROM files
      WHERE note_set_id = ${noteSetId}
        AND ( status = 'pending'
              OR ( status = 'processing'
                   AND stale_claims < ${MAX_PAGE_CRASHES - 1}
                   AND COALESCE(claimed_at, updated_at) < now() - make_interval(secs => ${visibilityTimeoutSec}) ) )
      ORDER BY sort_order, id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE files SET status = 'processing', claimed_at = now(), updated_at = now(),
      stale_claims = files.stale_claims + CASE WHEN next.taken_over THEN 1 ELSE 0 END
    FROM next
    WHERE files.id = next.id
    RETURNING files.id, files.original_name, files.sort_order, files.cleaned_blob_url, files.clean_analysis,
              files.source_id, files.source_page_number, files.image_edited_at, files.rerun_mode, files.stale_claims, next.taken_over
  `)
  const claimed = firstClaimRow(result)
  if (claimed?.takenOver) {
    // The worker that held this page died (killed for memory, say) or stalled.
    // A killed process reports nothing itself, so the worker that takes the page
    // over does: one Sentry issue, counted, with the page and its crashes so far.
    log.warn("page taken over from a worker that died or stalled", {
      fileId: claimed.id,
      noteSetId,
      crashes: claimed.staleClaims,
      maxCrashes: MAX_PAGE_CRASHES,
    })
  }
  return claimed
}

/**
 * A page a drain should look at now: queued, or held by a claim gone stale.
 * The `status IN` clause matches the partial index `files_queued_idx`.
 */
function queuedPage(visibilityTimeoutSec: number) {
  return sql`status IN ('pending', 'processing')
      AND ( status = 'pending'
            OR COALESCE(claimed_at, updated_at) < now() - make_interval(secs => ${visibilityTimeoutSec}) )`
}

/**
 * The note sets with a page a drain should look at now, oldest work first:
 * what `claimNextFile` would hand out, plus a stale page at the crash limit,
 * which the claim fails (`failCrashingPages`) instead. A worker machine looks
 * here when it boots and whenever it is idle, so a worker restarted after a
 * crash takes work again without waiting for a kick (lib/worker-loop.ts).
 */
export async function findQueuedNoteSets(
  visibilityTimeoutSec: number = CLAIM_VISIBILITY_TIMEOUT,
  limit = 20,
): Promise<string[]> {
  const result = await db.execute(sql`
    SELECT note_set_id FROM files
    WHERE ${queuedPage(visibilityTimeoutSec)}
    GROUP BY note_set_id
    ORDER BY min(created_at), note_set_id
    LIMIT ${limit}
  `)
  return rowsOf<{ note_set_id: string }>(result).map((row) => row.note_set_id)
}

/**
 * Does this note set have a page a drain should look at now? The same rule as
 * `findQueuedNoteSets`, for one set. The claim route asks before it holds a
 * claim open to wake another worker (lib/claim-hold.ts).
 */
export async function hasQueuedPages(
  noteSetId: string,
  visibilityTimeoutSec: number = CLAIM_VISIBILITY_TIMEOUT,
): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT 1 AS queued FROM files
    WHERE note_set_id = ${noteSetId}
      AND ${queuedPage(visibilityTimeoutSec)}
    LIMIT 1
  `)
  return rowsOf<{ queued: number }>(result).length > 0
}

/**
 * Process one claimed file. The file is already marked `processing` by the
 * claim; here we flip its stage_runs to `processing` (so the UI shows live
 * stages) then run the right path for how the page arrived:
 *
 * - **source page** (PDF fan-out): no blob yet — render this page from the
 *   shared source PDF, then orient → clean → split → extract. This is the
 *   common case; the heavy split work fans out one page per claim.
 * - **raw** (direct image upload): same full pipeline from the stored raw blob.
 * - **pre-cleaned** (legacy, an edited image): orient + clean already done,
 *   only extract remains.
 * - **re-run by hand** (`rerunMode`, lib/rerun-pages.ts): `raw` runs orient →
 *   clean → extract again from the stored raw scan, `vision` runs extract on
 *   the cleaned image with the vision model. Checked first, since such a
 *   page already has a cleaned image.
 *
 * All paths set the file `done` (and may create sibling rows for extra voices).
 */
async function processClaimedFile(
  file: ClaimedFile,
  noteSetId: string,
  storage: BlobStorage,
): Promise<void> {
  // Mark the stages this drain will actually complete as `processing` so the UI
  // shows live progress. On the pre-cleaned path orient + clean already ran at
  // page level (and are `done`) — only extract runs here, so leave them alone;
  // flipping them back to `processing` would strand them (processExtractOnly
  // never re-completes them). The source/raw paths run the full pipeline, so all
  // stages legitimately enter `processing`.
  const extractOnly = file.rerunMode === "vision" || (file.rerunMode === null && file.cleanedBlobUrl)
  const stagesToMark = extractOnly
    ? new Set(["extract"])
    : new Set(pipeline.fileStages.map((s) => s.name))
  for (const stage of pipeline.fileStages) {
    if (!stagesToMark.has(stage.name)) continue
    const sr = await db.query.stageRuns.findFirst({
      where: (sr, { and, eq }) => and(eq(sr.fileId, file.id), eq(sr.stage, stage.name)),
    })
    if (sr) {
      await db
        .update(stageRuns)
        .set({ status: "processing", updatedAt: new Date() })
        .where(eq(stageRuns.id, sr.id))
    }
  }

  if (file.rerunMode === "raw") {
    // Old imports may contain only a scanner's background JPEG. Keep the
    // page id and never re-split it or replace the archived original.
    const source = wholePdfPage(file)
    const recovered = source
      ? await recoverScannerPage(source.sourceId, source.page, storage, noteSetId).catch(() => null)
      : null
    if (recovered?.scannerMasks) {
      await processAndStore(file.id, noteSetId, recovered.image, storage, recovered.foregroundHeader)
      return
    }
    const rawBuffer = await storage.read(file.id, "raw")
    await processAndStore(file.id, noteSetId, rawBuffer, storage)
    return
  }

  if (extractOnly) {
    const readStartedAt = await readStartTime()
    const cleanedBuffer = await storage.read(file.id, "cleaned")
    const imageType =
      (file.cleanAnalysis as { imageType?: "sheet" | "cover" } | null)?.imageType ?? "sheet"
    await processExtractOnly(file.id, noteSetId, cleanedBuffer, imageType, storage, readStartedAt, {
      forceVision: file.rerunMode === "vision",
    })
    return
  }

  const target = { id: file.id, originalName: file.originalName, sortOrder: file.sortOrder }

  if (file.sourceId != null && file.sourcePageNumber != null) {
    // Time the source-PDF page render (fetch-cached proxy + rasterize). On the
    // source-page path this is otherwise invisible — no `pdf-split` row is
    // emitted — so `pdf-render` closes that gap in stage_timings.
    const page = await timed(
      { stage: "pdf-render", noteSetId, pageNumber: file.sourcePageNumber },
      () =>
        extractSourcePage(file.sourceId as string, file.sourcePageNumber as number, storage, {
          noteSetId,
        }),
    )
    await preparePageAndStore(target, noteSetId, page.image, storage, {
      pageNumber: file.sourcePageNumber,
      longSideMm: page.longSideMm,
      foregroundHeader: page.foregroundHeader,
    })
    return
  }

  const rawBuffer = await storage.read(file.id, "raw")
  await preparePageAndStore(target, noteSetId, rawBuffer, storage)
}

/**
 * Put claimed files back in the queue: `pending` again, with no claim, so the
 * next drain takes them at once instead of waiting out
 * `CLAIM_VISIBILITY_TIMEOUT`. Only rows still `processing` change, so a page
 * that finished in the meantime stays `done`. Returns how many went back.
 */
export async function releaseClaims(fileIds: string[]): Promise<number> {
  if (fileIds.length === 0) return 0
  const released = await db
    .update(files)
    .set({ status: "pending", claimedAt: null, updatedAt: new Date() })
    .where(and(inArray(files.id, fileIds), eq(files.status, "processing")))
    .returning({ id: files.id })
  return released.length
}

/**
 * Files this process has claimed and not finished: id → note set. On
 * `globalThis`, because the boot hook and the claim route load separate copies
 * of this module and both drain (lib/worker-loop.ts), while only one copy's
 * shutdown hook is kept (`onShutdown` replaces by name).
 */
const IN_FLIGHT_KEY = Symbol.for("@notegruva/web#ingest-in-flight")
const inFlight: Map<string, string> = ((globalThis as { [IN_FLIGHT_KEY]?: Map<string, string> })[
  IN_FLIGHT_KEY
] ??= new Map())

/** How long before the shutdown deadline the unfinished pages are handed back. */
const RELEASE_MARGIN_MS = 5_000
const IN_FLIGHT_POLL_MS = 250

/**
 * On the stop signal (a deploy, say): the drain loops stop claiming (they
 * check `isShuttingDown`), the pages already running get until shortly before
 * the deadline to finish, and whatever is still running then goes back to
 * the queue for the next drain (docs/spec.md, *Deploys and shutdown*).
 */
onShutdown("ingest-drain", async (deadline) => {
  while (inFlight.size > 0 && Date.now() < deadline - RELEASE_MARGIN_MS) {
    await new Promise((resolve) => setTimeout(resolve, IN_FLIGHT_POLL_MS))
  }
  const unfinished = [...inFlight.keys()]
  if (unfinished.length === 0) return
  const released = await releaseClaims(unfinished)
  log.info("shutdown: handed unfinished pages back to the queue", {
    released,
    noteSetIds: [...new Set(inFlight.values())],
  })
})

async function markFailed(id: string, message: string): Promise<void> {
  await db
    .update(files)
    .set({ status: "failed", errorMessage: message, updatedAt: new Date() })
    .where(eq(files.id, id))
}

/** Per-file lifecycle callbacks so a caller (e.g. the kick's SSE) can report progress. */
export interface DrainProgress {
  onFileStart?: (file: ClaimedFile) => void
  onFileDone?: (file: ClaimedFile) => void
  onFileError?: (file: ClaimedFile, message: string) => void
}

export interface DrainResult {
  claimed: number
  failed: number
}

/** Processes one claimed file. Overridable so the drain loop can be tested without OCR. */
export type FileProcessor = (
  file: ClaimedFile,
  noteSetId: string,
  storage: BlobStorage,
) => Promise<void>

/**
 * Drain a note set's queue on this machine: run `batchSize` workers that each
 * loop claim→process until the queue is dry. A worker that finishes a fast file
 * immediately claims the next, so load self-balances across workers (and, with
 * fan-out, across machines). A per-file error is terminal (`status='failed'`,
 * which the ready-check excludes) and never aborts the drain.
 */
export async function drainQueue(
  noteSetId: string,
  storage: BlobStorage,
  opts: { batchSize?: number; progress?: DrainProgress; processFile?: FileProcessor } = {},
): Promise<DrainResult> {
  const batchSize = Math.max(1, opts.batchSize ?? OCR_CONCURRENCY)
  const progress = opts.progress
  const processFile = opts.processFile ?? processClaimedFile
  let claimed = 0
  let failed = 0

  // Compute-cost telemetry (docs/spec.md, *Pipeline timing & telemetry*): one
  // `worker.page` row per claimed file with the wall time this machine spent
  // on it, and one `worker.drain` row per drain. Both name the machine, so the
  // seconds can be priced; `concurrency` says how many pages shared the
  // machine at once (at 1, page wall time is machine time). `headroom` says
  // how close the page came to the machine's memory and CPU limits
  // (lib/metrics/headroom.ts).
  const machine = machineInfo()
  const drainStart = performance.now()
  const uptimeSecAtStart = Math.round(process.uptime())
  countDrain()

  const worker = async (): Promise<void> => {
    for (;;) {
      // A stopping machine takes no new pages; the next drain elsewhere does.
      if (isShuttingDown()) return
      const file = await claimNextFile(noteSetId)
      if (!file) return
      if (isShuttingDown()) {
        await releaseClaims([file.id])
        return
      }
      inFlight.set(file.id, noteSetId)
      progress?.onFileStart?.(file)
      const pageStart = performance.now()
      const endHeadroom = startPageHeadroom()
      const pageRow = (success: boolean, error?: string) =>
        recordTiming({
          stage: "worker.page",
          noteSetId,
          fileId: file.id,
          pageNumber: file.sourcePageNumber ?? undefined,
          durationMs: Math.round(performance.now() - pageStart),
          success,
          detail: { machine, concurrency: batchSize, headroom: endHeadroom(), ...(error ? { error } : {}) },
        })
      try {
        await withNoteSetFeature(noteSetId, "ai", () => processFile(file, noteSetId, storage))
        claimed++
        countPageProcessed()
        pageRow(true)
        progress?.onFileDone?.(file)
      } catch (error) {
        if (isShuttingDown()) {
          // Cut short by the stop signal, not broken: back to the queue.
          await releaseClaims([file.id])
          return
        }
        failed++
        const message = error instanceof Error ? error.message : "Unknown error"
        pageRow(false, message)
        await markFailed(file.id, message)
        // The page is terminal now and the note set completes without it, so
        // nobody is told unless the operator is: this is the one failure the
        // director sees only as a missing part (docs/spec.md — *Operational
        // alerting*). Sentry groups by the thrown value, so a batch that fails
        // the same way stays one issue with a count.
        log.error("page failed in drain", error, { fileId: file.id, noteSetId })
        progress?.onFileError?.(file, message)
      } finally {
        endHeadroom() // a page handed back on shutdown writes no row, but its window still ends
        inFlight.delete(file.id)
        notePageDone()
      }
    }
  }

  await Promise.all(Array.from({ length: batchSize }, () => worker()))
  recordTiming({
    stage: "worker.drain",
    noteSetId,
    durationMs: Math.round(performance.now() - drainStart),
    success: true,
    detail: { machine, concurrency: batchSize, claimed, failed, uptimeSecAtStart },
  })
  return { claimed, failed }
}
