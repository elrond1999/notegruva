/**
 * Ingestion batches: one session of files that arrive without saying which
 * note set they belong to. A drop on the home page (`upload`), a printer's
 * SFTP session (`sftp`), or one email (`email`).
 *
 * Every file lands in the batch's staging note set and starts Phase 1 at
 * once. The staging set's upload gate holds Phase 2 until the batch closes;
 * then its ready-check sorts the pages into songs and matches them against
 * existing note sets (lib/ingest-grouping.ts). See docs/spec.md, *Batch
 * ingestion* → *Batches*.
 */
import { db } from "@/db/index"
import { files, ingestBatchDocuments, ingestBatches, noteSets } from "@/db/schema"
import { and, eq, gt, inArray, isNull, lt, lte, sql } from "drizzle-orm"
import { createId } from "@/lib/ids"
import { classifyUpload, intakeImage, intakePdf, nextSortBase } from "@/lib/ingest-intake"
import { kickProcessing, kickReadyCheck } from "@/lib/ingest-kick"
import { parseOutcome } from "@/lib/ingest-grouping"
import { getDefaultStorageMode, getStorage } from "@/lib/storage"

export type BatchChannel = "upload" | "sftp" | "email"

/** Title of the staging set while a batch is still arriving. */
export const STAGING_TITLES: Record<BatchChannel, string> = {
  upload: "Opplasting",
  sftp: "Skanning fra skriveren",
  email: "E-post",
}

const DEFAULT_SFTP_QUIET_SECONDS = 300
/** An upload batch is closed by the browser when its files have landed; this
 *  only matters when the tab went away mid-upload. */
const UPLOAD_QUIET_MS = 10 * 60_000

export function getBatchQuietMs(channel: BatchChannel = "sftp"): number {
  if (channel === "upload") return UPLOAD_QUIET_MS
  if (channel === "email") return 0
  const seconds = Number(process.env.SFTP_BATCH_QUIET_SECONDS)
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_SFTP_QUIET_SECONDS) * 1000
}

export interface OpenBatch {
  id: string
  stagingNoteSetId: string
  quietAt: Date
  channel: BatchChannel
}

async function createBatch(
  orgId: string,
  channel: BatchChannel,
  opts: { title?: string | null; titleHint?: string | null } = {},
): Promise<OpenBatch | null> {
  const id = createId()
  const stagingNoteSetId = createId()
  const quietAt = new Date(Date.now() + getBatchQuietMs(channel))
  await db.insert(noteSets).values({
    id: stagingNoteSetId,
    orgId,
    title: opts.title ?? STAGING_TITLES[channel],
    storageMode: getDefaultStorageMode(),
    ingestBatchId: id,
    // Gate Phase 2 from the start: the first file must not be analyzed alone.
    uploadingUntil: quietAt,
  })
  const [created] = await db
    .insert(ingestBatches)
    .values({
      id,
      orgId,
      channel,
      status: "open",
      quietAt,
      stagingNoteSetId,
      titleHint: opts.titleHint ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: ingestBatches.id })
  if (created) return { id, stagingNoteSetId, quietAt, channel }
  await db.delete(noteSets).where(eq(noteSets.id, stagingNoteSetId))
  return null
}

/**
 * Open a new batch for a drop on the home page or an email. Each is its own
 * session; only SFTP shares one open batch per org (`touchOpenSftpBatch`).
 */
export async function openBatch(
  orgId: string,
  channel: Exclude<BatchChannel, "sftp">,
  opts: { title?: string | null; titleHint?: string | null } = {},
): Promise<OpenBatch> {
  const batch = await createBatch(orgId, channel, opts)
  if (!batch) throw new Error("Could not open an ingest batch")
  return batch
}

/**
 * The org's open SFTP batch with its quiet time pushed forward, created if
 * there is none. The partial unique index allows one open SFTP batch per org,
 * so two files arriving at once converge: the loser of the insert drops its
 * staging set and touches the winner's batch on the next pass.
 */
async function touchOpenSftpBatch(orgId: string): Promise<OpenBatch> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const quietAt = new Date(Date.now() + getBatchQuietMs("sftp"))
    const [touched] = await db
      .update(ingestBatches)
      .set({ quietAt })
      .where(
        and(
          eq(ingestBatches.orgId, orgId),
          eq(ingestBatches.status, "open"),
          eq(ingestBatches.channel, "sftp"),
        ),
      )
      .returning({ id: ingestBatches.id, stagingNoteSetId: ingestBatches.stagingNoteSetId })
    if (touched) return { ...touched, quietAt, channel: "sftp" }
    const created = await createBatch(orgId, "sftp")
    if (created) return created
  }
  throw new Error("Could not open an ingest batch")
}

/**
 * Files of one batch land one at a time: intake derives `sort_order` from the
 * max already in the set, and a document's `sortStart` must be the base its
 * own pages got. The gateway and the home uploader already send one at a
 * time; this covers two connections for one batch reaching one machine.
 */
const batchLocks = new Map<string, Promise<unknown>>()

export async function withBatchLock<T>(batchId: string, work: () => Promise<T>): Promise<T> {
  const previous = batchLocks.get(batchId) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(work)
  batchLocks.set(batchId, run)
  try {
    return await run
  } finally {
    if (batchLocks.get(batchId) === run) batchLocks.delete(batchId)
  }
}

/**
 * Record one uploaded file of a batch. The caller mints the id before intake
 * and stamps the file's page rows with it (`files.batch_document_id`), so the
 * files view can follow the pages after sorting moves them.
 */
export async function recordBatchDocument(document: {
  id: string
  batchId: string
  name: string
  size: number
  sortStart: number
}): Promise<void> {
  await db.insert(ingestBatchDocuments).values(document)
}

/**
 * The open batch a note set is the staging set of, if any. The browser upload
 * route uses it to record each dropped file as a batch document.
 */
export async function findOpenBatchForStaging(noteSetId: string): Promise<OpenBatch | null> {
  const row = await db.query.ingestBatches.findFirst({
    where: and(eq(ingestBatches.stagingNoteSetId, noteSetId), eq(ingestBatches.status, "open")),
    columns: { id: true, stagingNoteSetId: true, quietAt: true, channel: true },
  })
  if (!row) return null
  const channel: BatchChannel =
    row.channel === "upload" || row.channel === "email" ? row.channel : "sftp"
  return { ...row, channel }
}

export interface BatchFile {
  name: string
  mimeType: string
  buffer: Buffer
}

/**
 * Land one file in a batch's staging set and record it as a document. Does
 * not kick processing: callers kick once per file (SFTP) or once at the end.
 */
export async function addBatchFile(batch: OpenBatch, file: BatchFile): Promise<void> {
  const kind = classifyUpload(file.name, file.mimeType)
  if (kind === "unsupported") throw new Error(`Unsupported file type: ${file.name}`)
  const noteSetId = batch.stagingNoteSetId
  await withBatchLock(batch.id, async () => {
    if (batch.channel === "sftp") {
      // Hold Phase 2 until the batch has gone quiet (the existing upload gate).
      await db
        .update(noteSets)
        .set({ uploadingUntil: batch.quietAt, updatedAt: new Date() })
        .where(eq(noteSets.id, noteSetId))
    }
    const sortStart = await nextSortBase(noteSetId)
    const storage = getStorage(getDefaultStorageMode())
    const documentId = createId()
    if (kind === "pdf") {
      await intakePdf(noteSetId, storage, file.name, file.buffer, {}, { batchDocumentId: documentId })
    } else {
      await intakeImage(noteSetId, storage, file.name, file.buffer, { batchDocumentId: documentId })
    }
    await recordBatchDocument({
      id: documentId,
      batchId: batch.id,
      name: file.name,
      size: file.buffer.length,
      sortStart,
    })
  })
}

export type ReceiveResult =
  | { accepted: true; batchId: string; noteSetId: string; quietAt: Date }
  | { accepted: false; reason: string }

/** Land one SFTP file in the org's open batch and start processing it. */
export async function receiveBatchFile(orgId: string, file: BatchFile): Promise<ReceiveResult> {
  if (classifyUpload(file.name, file.mimeType) === "unsupported") {
    return { accepted: false, reason: "Filtypen støttes ikke. Skann til PDF, PNG, JPG eller TIFF." }
  }
  const batch = await touchOpenSftpBatch(orgId)
  await addBatchFile(batch, file)
  await kickProcessing(batch.stagingNoteSetId, orgId)
  return {
    accepted: true,
    batchId: batch.id,
    noteSetId: batch.stagingNoteSetId,
    quietAt: batch.quietAt,
  }
}

/**
 * Close one claimed batch: lift the gate and re-arm the staging set's
 * ready-check, which groups it. A batch with no files (every file failed
 * intake) has nothing to group, so its empty staging set is removed instead
 * of lingering on the home page.
 */
async function finishClose(
  orgId: string,
  closed: { id: string; stagingNoteSetId: string },
): Promise<void> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(files)
    .where(eq(files.noteSetId, closed.stagingNoteSetId))
  if (count === 0) {
    await db.delete(noteSets).where(eq(noteSets.id, closed.stagingNoteSetId))
    await db
      .update(ingestBatches)
      .set({ status: "grouped", groupedAt: new Date(), outcome: [] })
      .where(eq(ingestBatches.id, closed.id))
    return
  }
  await db
    .update(noteSets)
    .set({ uploadingUntil: null, updatedAt: new Date() })
    .where(eq(noteSets.id, closed.stagingNoteSetId))
  kickReadyCheck(closed.stagingNoteSetId, orgId)
}

const closedColumns = { id: ingestBatches.id, stagingNoteSetId: ingestBatches.stagingNoteSetId }

/** Close a batch now: the browser says every file landed, or an email's
 *  attachments are in. A no-op for a batch that is no longer open. */
export async function closeBatch(batchId: string, orgId: string): Promise<boolean> {
  const [closed] = await db
    .update(ingestBatches)
    .set({ status: "closed", closedAt: new Date() })
    .where(
      and(
        eq(ingestBatches.id, batchId),
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "open"),
      ),
    )
    .returning(closedColumns)
  if (!closed) return false
  await finishClose(orgId, closed)
  return true
}

export type CloseResult = { closed: true; batchId: string } | { closed: false; quietAt: Date | null }

/**
 * Close the org's open SFTP batch if its quiet time has passed. The
 * conditional update means a file that arrived meanwhile (which pushed
 * `quiet_at`) keeps the batch open, and two closers cannot both win.
 */
export async function closeBatchIfQuiet(orgId: string): Promise<CloseResult> {
  const now = new Date()
  const [closed] = await db
    .update(ingestBatches)
    .set({ status: "closed", closedAt: now })
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "open"),
        eq(ingestBatches.channel, "sftp"),
        lte(ingestBatches.quietAt, now),
      ),
    )
    .returning(closedColumns)
  if (closed) {
    await finishClose(orgId, closed)
    return { closed: true, batchId: closed.id }
  }
  const open = await db.query.ingestBatches.findFirst({
    where: and(
      eq(ingestBatches.orgId, orgId),
      eq(ingestBatches.status, "open"),
      eq(ingestBatches.channel, "sftp"),
    ),
    columns: { quietAt: true },
  })
  return { closed: false, quietAt: open?.quietAt ?? null }
}

/**
 * Backstop for every closer that can go missing: the SFTP gateway's timer
 * (restart) and the browser's "all landed" call (closed tab). Runs on page
 * loads for one org, and from the sweep for every org; cheap when nothing is
 * open. Returns how many batches it closed.
 */
export async function closeQuietBatches(orgId?: string, now = new Date()): Promise<number> {
  const closed = await db
    .update(ingestBatches)
    .set({ status: "closed", closedAt: now })
    .where(
      and(
        orgId ? eq(ingestBatches.orgId, orgId) : undefined,
        eq(ingestBatches.status, "open"),
        lte(ingestBatches.quietAt, now),
      ),
    )
    .returning({ ...closedColumns, orgId: ingestBatches.orgId })
  for (const batch of closed) await finishClose(batch.orgId, batch)
  return closed.length
}

/** A closed or grouped batch whose next step has not happened for this long
 *  is assumed to have lost its poke. Longer than any settle timer. */
const STALE_MS = 2 * 60_000
/** How far back the sweep looks at grouped batches. Older ones are history. */
const SWEEP_LOOKBACK_MS = 24 * 60 * 60_000

export interface SweepResult {
  /** Open batches whose quiet time had passed. */
  closed: number
  /** Closed batches whose sorting was re-fired. */
  regrouped: number
  /** Note sets of grouped batches whose analysis was re-fired. */
  reanalyzed: number
}

/**
 * The scheduler this app does not have, run by the always-on SFTP gateway
 * every minute and at its boot (`POST /api/ingest/sftp/sweep`). Each step a
 * batch takes is fired once by something that can go missing: the gateway's
 * in-memory quiet timer, one fire-and-forget poke at a worker, a settle
 * timer on that worker. The sweep re-fires whatever went missing, so a batch
 * never waits for a page load that the missing email was supposed to cause.
 *
 * Idempotent: closing and grouping claim with conditional updates, and the
 * ready-check returns early when a run is active or nothing changed. See
 * docs/spec.md, *Batch ingestion* → *Batches*.
 */
export async function sweepBatches(now = new Date()): Promise<SweepResult> {
  const closed = await closeQuietBatches(undefined, now)
  const stale = new Date(now.getTime() - STALE_MS)

  // Closed, but the poke that should have sorted it never ran.
  const unsorted = await db
    .select({ orgId: ingestBatches.orgId, stagingNoteSetId: ingestBatches.stagingNoteSetId })
    .from(ingestBatches)
    .where(and(eq(ingestBatches.status, "closed"), lt(ingestBatches.closedAt, stale)))
  for (const batch of unsorted) kickReadyCheck(batch.stagingNoteSetId, batch.orgId)

  // Grouped, but a note set of the batch never ran (or re-ran) its analysis.
  // A set still in `file_processing` with nothing left to process has lost
  // its poke on any channel; a batch that still owes its email gets every
  // set re-checked, since the check is a no-op when nothing changed.
  const grouped = await db
    .select({
      orgId: ingestBatches.orgId,
      channel: ingestBatches.channel,
      notifiedAt: ingestBatches.notifiedAt,
      outcome: ingestBatches.outcome,
    })
    .from(ingestBatches)
    .where(
      and(
        eq(ingestBatches.status, "grouped"),
        lt(ingestBatches.groupedAt, stale),
        gt(ingestBatches.groupedAt, new Date(now.getTime() - SWEEP_LOOKBACK_MS)),
      ),
    )
  let reanalyzed = 0
  for (const batch of grouped) {
    const ids = parseOutcome(batch.outcome).map((o) => o.noteSetId)
    if (ids.length === 0) continue
    const owesEmail =
      batch.notifiedAt === null && (batch.channel === "sftp" || batch.channel === "email")
    const sets = await db
      .select({ id: noteSets.id, pipelineStatus: noteSets.pipelineStatus })
      .from(noteSets)
      .where(
        and(
          inArray(noteSets.id, ids),
          eq(noteSets.orgId, batch.orgId),
          lt(noteSets.updatedAt, stale),
          owesEmail ? undefined : eq(noteSets.pipelineStatus, "file_processing"),
        ),
      )
    for (const set of sets) {
      const [{ active }] = await db
        .select({ active: sql<number>`count(*)::int` })
        .from(files)
        .where(
          and(eq(files.noteSetId, set.id), sql`${files.status} IN ('pending', 'processing')`),
        )
      if (active > 0) continue
      kickReadyCheck(set.id, batch.orgId)
      reanalyzed++
    }
  }

  return { closed, regrouped: unsorted.length, reanalyzed }
}
