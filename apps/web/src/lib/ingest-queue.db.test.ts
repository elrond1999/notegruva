import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest"
import { and, eq, isNull } from "drizzle-orm"
import { resetMetricsSink, setMetricsSink, type TimingEvent } from "@notegruva/telemetry"
import {
  hasTestDb,
  connectTestDb,
  disconnectTestDb,
  resetDb,
  seedNoteSet,
  seedFile,
} from "../test/db.js"
import {
  files,
  stageRuns,
  noteSets,
  ingestBatches,
  ingestBatchDocuments,
  emailDeliveries,
  orgUsage,
} from "../db/schema.js"
import type { BlobStorage } from "../lib/storage/types.js"
import type { ClaimedFile } from "./claim-row.js"
import type { MailMessage } from "./mail.js"

// runDedupe pulls the whole VLM/analyze chain; the ready-check tests only care
// that Phase 2 is *triggered* once, so stub it out.
const runDedupe = vi.fn(async () => {})
vi.mock("@/lib/run-dedupe", () => ({ runDedupe }))

// SFTP intake: the kick would start a real drain (OCR) and the storage would
// write to S3. The batch tests only care that both are called.
const kickProcessing = vi.fn(async () => ({ mode: "idle" as const, pending: 0 }))
const kickReadyCheck = vi.fn()
vi.mock("@/lib/ingest-kick", () => ({ kickProcessing, kickReadyCheck }))
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({ upload: async () => "blob://x", read: async () => Buffer.alloc(0) }),
  getDefaultStorageMode: () => "local",
}))

// Imported after the mock is declared (vi.mock is hoisted regardless).
const { claimNextFile, drainQueue, findQueuedNoteSets, hasQueuedPages, releaseClaims, MAX_PAGE_CRASHES, PAGE_CRASH_MESSAGE } =
  await import("./ingest-queue.js")
const {
  checkNoteSetReady,
  startNoteSetPipeline,
  startPipelineIfReady,
  stampPagesAdded,
  __clearSettleTimersForTests,
  __setSettleMsForTests,
} = await import("./note-set-ready.js")
const { busyState, __resetBusyForTests } = await import("./process-busy.js")
const {
  receiveBatchFile,
  closeBatchIfQuiet,
  closeBatch,
  openBatch,
  addBatchFile,
  sweepBatches,
  STAGING_TITLES,
} = await import("./ingest-batch.js")
const { resetFailedFile } = await import("./reprocess.js")
const { mergeNoteSetInto } = await import("./note-set-merge.js")
const { checkForDuplicateSet } = await import("./note-set-duplicates.js")
const STAGING_TITLE = STAGING_TITLES.sftp
const { maybeNotifyBatch } = await import("./batch-notify.js")
const { __setMailProviderForTests } = await import("./mail.js")
const { issueSftpPassword, verifySftpLogin } = await import("./sftp-account.js")
const { refreshVoiceSummary, backfillVoiceSummaries } = await import("./voice-summary.js")
const { parseVoiceSummary } = await import("./note-set-status.js")
const { countNoteSetsUsed, recordNoteSetsCreated } = await import("./org-usage.js")
const { latestPageAt, isApprovalCurrent } = await import("./note-set-approval.js")

const noStorage = {
  read: async () => Buffer.alloc(0),
  upload: async () => "",
} as unknown as BlobStorage

describe.skipIf(!hasTestDb)("pull queue (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    runDedupe.mockClear()
    __clearSettleTimersForTests()
    await resetDb()
  })
  afterEach(() => {
    __clearSettleTimersForTests()
  })

  describe("claimNextFile", () => {
    it("claims a pending file and stamps it processing + claimed_at", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const fileId = await seedFile({ noteSetId, cleanedBlobUrl: "s3://c/f" })

      const claimed = await claimNextFile(noteSetId)
      expect(claimed?.id).toBe(fileId)
      expect(claimed?.cleanedBlobUrl).toBe("s3://c/f")

      const [row] = await db.select().from(files).where(eq(files.id, fileId))
      expect(row.status).toBe("processing")
      expect(row.claimedAt).toBeInstanceOf(Date)
    })

    it("returns null when nothing is claimable", async () => {
      const noteSetId = await seedNoteSet()
      expect(await claimNextFile(noteSetId)).toBeNull()
    })

    it("claims in sort_order", async () => {
      const noteSetId = await seedNoteSet()
      const second = await seedFile({ noteSetId, sortOrder: 2 })
      const first = await seedFile({ noteSetId, sortOrder: 1 })

      expect((await claimNextFile(noteSetId))?.id).toBe(first)
      expect((await claimNextFile(noteSetId))?.id).toBe(second)
    })

    it("only claims files from the requested note set", async () => {
      const a = await seedNoteSet()
      const b = await seedNoteSet()
      await seedFile({ noteSetId: b })

      expect(await claimNextFile(a)).toBeNull()
    })

    it("never claims done or failed files", async () => {
      const noteSetId = await seedNoteSet()
      await seedFile({ noteSetId, status: "done" })
      await seedFile({ noteSetId, status: "failed" })

      expect(await claimNextFile(noteSetId)).toBeNull()
    })

    it("returns source-PDF fan-out fields so the worker can render its page", async () => {
      const noteSetId = await seedNoteSet()
      const fileId = await seedFile({
        noteSetId,
        sortOrder: 300,
        sourceId: "src-abc",
        sourcePageNumber: 3,
      })

      const claimed = await claimNextFile(noteSetId)
      expect(claimed?.id).toBe(fileId)
      expect(claimed?.sortOrder).toBe(300)
      expect(claimed?.sourceId).toBe("src-abc")
      expect(claimed?.sourcePageNumber).toBe(3)
      // No pre-cleaned blob → the worker renders + runs the full pipeline.
      expect(claimed?.cleanedBlobUrl).toBeNull()
    })
  })

  describe("stale-claim sweep", () => {
    it("reclaims a file stuck processing past the visibility timeout", async () => {
      const noteSetId = await seedNoteSet()
      const stale = await seedFile({
        noteSetId,
        status: "processing",
        claimedAt: new Date(Date.now() - 600_000), // 10 min ago
      })
      // 300s default timeout → 10-min-old claim is stale.
      expect((await claimNextFile(noteSetId))?.id).toBe(stale)
    })

    it("does not reclaim a fresh in-flight file", async () => {
      const noteSetId = await seedNoteSet()
      await seedFile({ noteSetId, status: "processing", claimedAt: new Date() })
      expect(await claimNextFile(noteSetId)).toBeNull()
    })

    it("reclaims a processing file with no claim once its last write is stale", async () => {
      // Re-extract runs before 2026-11-03 hid their pages this way; a run that
      // died left them stranded for good.
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const stranded = await seedFile({ noteSetId, status: "processing", claimedAt: null })
      await db.update(files).set({ updatedAt: new Date(Date.now() - 600_000) }).where(eq(files.id, stranded))

      expect((await claimNextFile(noteSetId))?.id).toBe(stranded)
    })

    it("does not reclaim a processing file with no claim that was just written", async () => {
      const noteSetId = await seedNoteSet()
      await seedFile({ noteSetId, status: "processing", claimedAt: null })
      expect(await claimNextFile(noteSetId)).toBeNull()
    })
  })

  describe("hasQueuedPages", () => {
    it("is true for a set with a pending page or a stale claim, and only for that set", async () => {
      const pending = await seedNoteSet()
      const stale = await seedNoteSet()
      const busy = await seedNoteSet()
      const finished = await seedNoteSet()
      await seedFile({ noteSetId: pending, status: "pending" })
      await seedFile({ noteSetId: stale, status: "processing", claimedAt: new Date(Date.now() - 600_000) })
      await seedFile({ noteSetId: busy, status: "processing", claimedAt: new Date() })
      await seedFile({ noteSetId: finished, status: "done" })
      await seedFile({ noteSetId: finished, status: "failed" })

      expect(await hasQueuedPages(pending)).toBe(true)
      expect(await hasQueuedPages(stale)).toBe(true)
      // Every page is in a worker's hands, or finished: nothing another machine could take.
      expect(await hasQueuedPages(busy)).toBe(false)
      expect(await hasQueuedPages(finished)).toBe(false)
    })
  })

  describe("findQueuedNoteSets", () => {
    it("lists every set a drain could claim from, oldest work first", async () => {
      const db = connectTestDb()
      const older = await seedNoteSet()
      const newer = await seedNoteSet()
      const staleOnly = await seedNoteSet()
      const busyOnly = await seedNoteSet()
      const doneOnly = await seedNoteSet()

      const olderPage = await seedFile({ noteSetId: older, status: "pending" })
      await db.update(files).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(files.id, olderPage))
      await seedFile({ noteSetId: newer, status: "pending" })
      await seedFile({ noteSetId: newer, status: "done" })
      const stale = await seedFile({ noteSetId: staleOnly, status: "processing", claimedAt: new Date(Date.now() - 600_000) })
      await db.update(files).set({ createdAt: new Date(Date.now() - 30_000) }).where(eq(files.id, stale))
      await seedFile({ noteSetId: busyOnly, status: "processing", claimedAt: new Date() })
      await seedFile({ noteSetId: doneOnly, status: "done" })

      expect(await findQueuedNoteSets()).toEqual([older, staleOnly, newer])
    })

    it("returns nothing when no page is claimable", async () => {
      const noteSetId = await seedNoteSet()
      await seedFile({ noteSetId, status: "processing", claimedAt: new Date() })
      await seedFile({ noteSetId, status: "failed" })
      expect(await findQueuedNoteSets()).toEqual([])
    })

    it("lists a set whose only page is a stale one at the crash limit, so a drain fails it", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const page = await seedFile({ noteSetId, status: "processing", claimedAt: new Date(Date.now() - 600_000) })
      await db.update(files).set({ staleClaims: MAX_PAGE_CRASHES - 1 }).where(eq(files.id, page))

      expect(await findQueuedNoteSets()).toEqual([noteSetId])
      expect(await claimNextFile(noteSetId)).toBeNull()
      const [row] = await db.select({ status: files.status }).from(files).where(eq(files.id, page))
      expect(row.status).toBe("failed")
    })
  })

  describe("pages that keep killing their worker", () => {
    const longAgo = (): Date => new Date(Date.now() - 600_000)
    const staleClaimsOf = async (id: string): Promise<number> => {
      const db = connectTestDb()
      const [row] = await db.select({ staleClaims: files.staleClaims }).from(files).where(eq(files.id, id))
      return row.staleClaims
    }

    it("counts a take-over of a stale claim, not a first claim", async () => {
      const noteSetId = await seedNoteSet()
      const crashed = await seedFile({ noteSetId, sortOrder: 0, status: "processing", claimedAt: longAgo() })
      const fresh = await seedFile({ noteSetId, sortOrder: 1 })

      const first = await claimNextFile(noteSetId)
      const second = await claimNextFile(noteSetId)

      expect(first).toMatchObject({ id: crashed, takenOver: true, staleClaims: 1 })
      expect(second).toMatchObject({ id: fresh, takenOver: false, staleClaims: 0 })
      expect(await staleClaimsOf(crashed)).toBe(1)
      expect(await staleClaimsOf(fresh)).toBe(0)
    })

    // warn and error are the levels the logger sends to Sentry (lib/log.ts); the
    // console sink prints them with console.warn / console.error.
    it("reports a take-over as a warning, since the killed worker cannot", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const noteSetId = await seedNoteSet()
      const crashed = await seedFile({ noteSetId, status: "processing", claimedAt: longAgo() })
      await seedFile({ noteSetId, sortOrder: 1 })

      await claimNextFile(noteSetId)
      await claimNextFile(noteSetId)

      const reports = warn.mock.calls.filter((c) => c.some((p) => String(p).includes("taken over from a worker")))
      expect(reports).toHaveLength(1)
      expect(JSON.stringify(reports[0])).toContain(crashed)
      warn.mockRestore()
    })

    it("does not count a page handed back on a deploy", async () => {
      const noteSetId = await seedNoteSet()
      const page = await seedFile({ noteSetId })

      await claimNextFile(noteSetId)
      expect(await releaseClaims([page])).toBe(1)
      expect((await claimNextFile(noteSetId))?.id).toBe(page)

      expect(await staleClaimsOf(page)).toBe(0)
    })

    it("still takes over a page one crash below the limit", async () => {
      const noteSetId = await seedNoteSet()
      const page = await seedFile({
        noteSetId,
        status: "processing",
        claimedAt: longAgo(),
        staleClaims: MAX_PAGE_CRASHES - 2,
      })

      expect((await claimNextFile(noteSetId))?.id).toBe(page)
      expect(await staleClaimsOf(page)).toBe(MAX_PAGE_CRASHES - 1)
    })

    it("fails a page at the limit instead of handing it out, and claims the next page", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const crashing = await seedFile({
        noteSetId,
        sortOrder: 0,
        status: "processing",
        claimedAt: longAgo(),
        staleClaims: MAX_PAGE_CRASHES - 1,
        withStages: true,
      })
      await db.update(stageRuns).set({ status: "processing" }).where(eq(stageRuns.fileId, crashing))
      const next = await seedFile({ noteSetId, sortOrder: 1 })
      const error = vi.spyOn(console, "error").mockImplementation(() => {})

      expect((await claimNextFile(noteSetId))?.id).toBe(next)

      const reports = error.mock.calls.filter((c) => c.some((p) => String(p).includes("died with it repeatedly")))
      expect(reports).toHaveLength(1)
      expect(JSON.stringify(reports[0])).toContain(crashing)
      error.mockRestore()

      const [row] = await db.select().from(files).where(eq(files.id, crashing))
      expect(row.status).toBe("failed")
      expect(row.errorMessage).toBe(PAGE_CRASH_MESSAGE)
      expect(row.claimedAt).toBeNull()
      const stages = await db.select().from(stageRuns).where(eq(stageRuns.fileId, crashing))
      expect(stages.every((s) => s.status === "failed" && s.error === PAGE_CRASH_MESSAGE)).toBe(true)
      expect(await claimNextFile(noteSetId)).toBeNull()
    })

    it("leaves a page at the limit alone while its worker is still on it", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const page = await seedFile({
        noteSetId,
        status: "processing",
        claimedAt: new Date(),
        staleClaims: MAX_PAGE_CRASHES - 1,
      })

      expect(await claimNextFile(noteSetId)).toBeNull()
      const [row] = await db.select().from(files).where(eq(files.id, page))
      expect(row.status).toBe("processing")
    })
  })

  describe("atomicity (FOR UPDATE SKIP LOCKED)", () => {
    it("never hands the same file to two concurrent claimers", async () => {
      const noteSetId = await seedNoteSet()
      for (let i = 0; i < 8; i++) await seedFile({ noteSetId, sortOrder: i })

      const claims = await Promise.all(Array.from({ length: 8 }, () => claimNextFile(noteSetId)))
      const ids = claims.filter((c): c is ClaimedFile => c !== null).map((c) => c.id)

      expect(ids).toHaveLength(8)
      expect(new Set(ids).size).toBe(8) // all distinct — no double-claim
    })

    it("hands out each file once when claimers outnumber files", async () => {
      const noteSetId = await seedNoteSet()
      for (let i = 0; i < 5; i++) await seedFile({ noteSetId, sortOrder: i })

      const claims = await Promise.all(Array.from({ length: 8 }, () => claimNextFile(noteSetId)))
      const ids = claims.filter((c): c is ClaimedFile => c !== null).map((c) => c.id)

      expect(new Set(ids).size).toBe(5)
      expect(claims.filter((c) => c === null)).toHaveLength(3)
    })
  })

  describe("drainQueue", () => {
    const markDone: (file: ClaimedFile) => Promise<void> = async (file) => {
      const db = connectTestDb()
      await db.update(files).set({ status: "done" }).where(eq(files.id, file.id))
    }

    it("drains every pending file to done", async () => {
      const noteSetId = await seedNoteSet()
      for (let i = 0; i < 10; i++) await seedFile({ noteSetId, sortOrder: i })

      const result = await drainQueue(noteSetId, noStorage, {
        batchSize: 4,
        processFile: (file) => markDone(file),
      })

      expect(result).toEqual({ claimed: 10, failed: 0 })
      // A second drain finds nothing left.
      expect(await drainQueue(noteSetId, noStorage, { processFile: (file) => markDone(file) })).toEqual({
        claimed: 0,
        failed: 0,
      })
    })

    it("marks a file failed on processor error and keeps draining", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const ids: string[] = []
      for (let i = 0; i < 5; i++) ids.push(await seedFile({ noteSetId, sortOrder: i }))

      const result = await drainQueue(noteSetId, noStorage, {
        batchSize: 2,
        processFile: async (file) => {
          if (file.id === ids[2]) throw new Error("boom")
          await markDone(file)
        },
      })

      expect(result).toEqual({ claimed: 4, failed: 1 })
      const [failedRow] = await db.select().from(files).where(eq(files.id, ids[2]))
      expect(failedRow.status).toBe("failed")
      expect(failedRow.errorMessage).toBe("boom")
    })

    it("writes each page's headroom on its worker.page row", async () => {
      const events: TimingEvent[] = []
      setMetricsSink({ record: (event) => events.push(event) })
      try {
        const noteSetId = await seedNoteSet()
        for (let i = 0; i < 3; i++) await seedFile({ noteSetId, sortOrder: i })
        await drainQueue(noteSetId, noStorage, { batchSize: 2, processFile: (file) => markDone(file) })
      } finally {
        resetMetricsSink()
      }
      const pages = events.filter((e) => e.stage === "worker.page")
      expect(pages).toHaveLength(3)
      for (const page of pages) {
        const headroom = (page.detail as { headroom?: { peakRssMb: number; rssEndMb: number } }).headroom
        expect(headroom?.peakRssMb).toBeGreaterThan(0)
        expect(headroom?.rssEndMb).toBeGreaterThan(0)
      }
    })
  })

  describe("ready-check triggers Phase 2 once", () => {
    async function seedDoneSet(): Promise<string> {
      const noteSetId = await seedNoteSet()
      for (let i = 0; i < 3; i++) {
        const id = await seedFile({ noteSetId, status: "done", sortOrder: i, withStages: true })
        const db = connectTestDb()
        await db
          .update(stageRuns)
          .set({ status: "done" })
          .where(eq(stageRuns.fileId, id))
      }
      return noteSetId
    }

    it("starts the note-set pipeline exactly once across repeated drains", async () => {
      const db = connectTestDb()
      const noteSetId = await seedDoneSet()

      await startNoteSetPipeline(noteSetId, "test-org")
      await startNoteSetPipeline(noteSetId, "test-org") // second machine going idle

      expect(runDedupe).toHaveBeenCalledTimes(1)

      const [ns] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
      expect(ns.pipelineStatus).toBe("deduping")

      // Exactly one set of note-set-level stage_runs (fileId IS NULL).
      const setStages = await db.query.stageRuns.findMany({
        where: (sr, { and, eq, isNull }) => and(eq(sr.noteSetId, noteSetId), isNull(sr.fileId)),
      })
      const uniqueStageNames = new Set(setStages.map((s) => s.stage))
      expect(setStages.length).toBe(uniqueStageNames.size) // no duplicates
      expect(setStages.length).toBeGreaterThan(0)
    })

    it("clears the duplicate links pages bring from another set before the first run", async () => {
      const db = connectTestDb()
      const noteSetId = await seedDoneSet()
      const rows = await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, noteSetId)).orderBy(files.sortOrder)
      const [page, copy] = rows.map((r) => r.id)
      await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, copy))

      await startNoteSetPipeline(noteSetId, "test-org")

      expect(runDedupe).toHaveBeenCalledTimes(1)
      const moved = await db.query.files.findFirst({ where: eq(files.id, copy) })
      expect(moved?.duplicateOfId).toBeNull()
    })

    it("keeps the older version of a page a person asked to scan again", async () => {
      const db = connectTestDb()
      const noteSetId = await seedDoneSet()
      const rows = await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, noteSetId)).orderBy(files.sortOrder)
      const [page, copy] = rows.map((r) => r.id)
      await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, copy))
      await db.update(files).set({ rescanRequestedAt: new Date(Date.now() + 60_000) }).where(eq(files.id, page))

      await startNoteSetPipeline(noteSetId, "test-org")

      const kept = await db.query.files.findFirst({ where: eq(files.id, copy) })
      expect(kept?.duplicateOfId).toBe(page)
    })

    it("leaves the links a finished run made alone", async () => {
      const db = connectTestDb()
      const noteSetId = await seedDoneSet()
      await startNoteSetPipeline(noteSetId, "test-org")
      await db
        .update(stageRuns)
        .set({ status: "done", updatedAt: new Date(Date.now() + 60_000) })
        .where(and(eq(stageRuns.noteSetId, noteSetId), isNull(stageRuns.fileId)))
      const rows = await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, noteSetId)).orderBy(files.sortOrder)
      const [page, copy] = rows.map((r) => r.id)
      await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, copy))

      await startNoteSetPipeline(noteSetId, "test-org")

      const row = await db.query.files.findFirst({ where: eq(files.id, copy) })
      expect(row?.duplicateOfId).toBe(page)
    })
  })

  describe("ready-check keeps a worker busy", () => {
    beforeEach(() => {
      __resetBusyForTests()
    })

    it("holds the process busy from scheduling until the check has run", async () => {
      __setSettleMsForTests(20)
      try {
        // A set with no pages: the check finds nothing and ends without Phase 2.
        checkNoteSetReady("no-such-set", "test-org")
        checkNoteSetReady("no-such-set", "test-org") // re-armed: still one hold
        expect(busyState().holds).toBe(1)
        await vi.waitFor(() => expect(busyState().holds).toBe(0), { timeout: 5_000, interval: 10 })
      } finally {
        __setSettleMsForTests()
      }
    })

    it("releases the hold when a direct run replaces the pending check", async () => {
      const noteSetId = await seedNoteSet()
      checkNoteSetReady(noteSetId, "test-org")
      expect(busyState().holds).toBe(1)
      await startNoteSetPipeline(noteSetId, "test-org")
      expect(busyState().holds).toBe(0)
    })
  })

  describe("upload gate defers Phase 2", () => {
    it("does not start the pipeline while uploads are in flight, then does once cleared", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const id = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))

      // Gate open (uploads still landing) → defer.
      await db
        .update(noteSets)
        .set({ uploadingUntil: new Date(Date.now() + 30_000) })
        .where(eq(noteSets.id, noteSetId))
      await startPipelineIfReady(noteSetId, "test-org")
      expect(runDedupe).not.toHaveBeenCalled()

      // Gate cleared → run.
      await db.update(noteSets).set({ uploadingUntil: null }).where(eq(noteSets.id, noteSetId))
      await startPipelineIfReady(noteSetId, "test-org")
      expect(runDedupe).toHaveBeenCalledTimes(1)
    })

    it("explicit re-run paths bypass the gate", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const id = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))
      await db
        .update(noteSets)
        .set({ uploadingUntil: new Date(Date.now() + 30_000) })
        .where(eq(noteSets.id, noteSetId))

      // startNoteSetPipeline (reextract/dev) ignores the gate.
      await startNoteSetPipeline(noteSetId, "test-org")
      expect(runDedupe).toHaveBeenCalledTimes(1)
    })
  })

  describe("re-runnable Phase 2 (straggler / second-drop safety net)", () => {
    // Simulate a completed prior run: note-set stages all `done` at time T0.
    async function seedCompletedRun(noteSetId: string, ranAt: Date): Promise<void> {
      const db = connectTestDb()
      for (const stage of ["dedupe", "analyze", "store"]) {
        await db.insert(stageRuns).values({
          id: `${stage}-${noteSetId}`,
          stage,
          noteSetId,
          status: "done",
          createdAt: ranAt,
          updatedAt: ranAt,
        })
      }
    }

    it("re-runs when a file completes after the previous run", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const ranAt = new Date(Date.now() - 60_000)
      // One file that finished before the prior run.
      const old = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(files).set({ updatedAt: ranAt }).where(eq(files.id, old))
      await seedCompletedRun(noteSetId, ranAt)

      // A straggler finishes *after* the prior run (e.g. the rest of a PDF that
      // landed after Phase 2 fired early on a partial set).
      const straggler = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, straggler))

      await startPipelineIfReady(noteSetId, "test-org")

      // Re-ran: dedupe invoked again and a fresh set of note-set stages exists.
      expect(runDedupe).toHaveBeenCalledTimes(1)
      const [ns] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
      expect(ns.pipelineStatus).toBe("deduping")
    })

    it("does not re-run when no new files completed since the previous run", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const ranAt = new Date()
      const id = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))
      await db.update(files).set({ updatedAt: new Date(Date.now() - 60_000) }).where(eq(files.id, id))
      await seedCompletedRun(noteSetId, ranAt)

      await startPipelineIfReady(noteSetId, "test-org")
      expect(runDedupe).not.toHaveBeenCalled()
    })

    it("re-runs when pages were added after the previous run, whatever their rows say", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const ranAt = new Date(Date.now() - 60_000)
      const id = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))
      await db.update(files).set({ updatedAt: new Date(Date.now() - 120_000) }).where(eq(files.id, id))
      await seedCompletedRun(noteSetId, ranAt)

      // A merge stamps the set; the page rows it moved in are older than the run.
      await stampPagesAdded(noteSetId)
      const [stamped] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
      expect(stamped.pipelineStatus).toBe("file_processing")

      await startPipelineIfReady(noteSetId, "test-org")
      expect(runDedupe).toHaveBeenCalledTimes(1)
      const [ns] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
      expect(ns.pipelineStatus).toBe("deduping")
    })

    it("does not re-run for pages added before the previous run started", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet({ pagesAddedAt: new Date(Date.now() - 120_000) })
      const ranAt = new Date(Date.now() - 60_000)
      const id = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))
      await db.update(files).set({ updatedAt: new Date(Date.now() - 120_000) }).where(eq(files.id, id))
      await seedCompletedRun(noteSetId, ranAt)

      await startPipelineIfReady(noteSetId, "test-org")
      expect(runDedupe).not.toHaveBeenCalled()
    })

    it("waits (no second run) while a prior run is still in progress", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const id = await seedFile({ noteSetId, status: "done", withStages: true })
      await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))
      // Prior run still going: dedupe done, analyze processing.
      await db.insert(stageRuns).values([
        { id: `dedupe-${noteSetId}`, stage: "dedupe", noteSetId, status: "done" },
        { id: `analyze-${noteSetId}`, stage: "analyze", noteSetId, status: "processing" },
        { id: `store-${noteSetId}`, stage: "store", noteSetId, status: "blocked" },
      ])

      await startPipelineIfReady(noteSetId, "test-org")
      expect(runDedupe).not.toHaveBeenCalled()
    })
  })

  describe("ingest batches", () => {
    const png = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from("not really a png") })

    /** A done page whose stored OCR prints `title` as its only line. */
    async function seedTitledPage(
      noteSetId: string,
      sortOrder: number,
      title: string,
      credit?: string,
    ): Promise<string> {
      const db = connectTestDb()
      const id = await seedFile({ noteSetId, status: "done", sortOrder })
      await db.insert(stageRuns).values({
        id: `${id}-extract`,
        stage: "extract",
        fileId: id,
        noteSetId,
        status: "done",
        result: {
          ocrText: [title, credit].filter(Boolean).join("\n"),
          lines: [
            ...(title ? [{ text: title, height: 40, centerY: 100, confidence: 0.9 }] : []),
            ...(credit ? [{ text: credit, height: 20, centerY: 160, confidence: 0.9 }] : []),
          ],
          pageHeight: 1000,
        },
      })
      return id
    }

    async function seedClosedBatch(): Promise<{ batchId: string; stagingId: string }> {
      return seedClosedBatchWithId("batch-1")
    }

    async function seedClosedBatchWithId(
      batchId: string,
      channel: "sftp" | "upload" = "sftp",
    ): Promise<{ batchId: string; stagingId: string }> {
      const db = connectTestDb()
      const stagingId = await seedNoteSet({ title: STAGING_TITLE, ingestBatchId: batchId })
      await db.insert(ingestBatches).values({
        id: batchId,
        orgId: "test-org",
        channel,
        status: "closed",
        quietAt: new Date(Date.now() - 1000),
        stagingNoteSetId: stagingId,
      })
      return { batchId, stagingId }
    }

    async function seedDocument(batchId: string, name: string, sortStart: number): Promise<void> {
      await connectTestDb()
        .insert(ingestBatchDocuments)
        .values({ id: `doc-${name}`, batchId, name, sortStart })
    }

    beforeEach(() => {
      kickProcessing.mockClear()
      kickReadyCheck.mockClear()
    })

    it("lands files of one session in one open batch and holds Phase 2", async () => {
      const db = connectTestDb()
      const first = await receiveBatchFile("test-org", png("scan1.png"))
      const second = await receiveBatchFile("test-org", png("scan2.png"))
      expect(first.accepted && second.accepted).toBe(true)
      if (!first.accepted || !second.accepted) return
      expect(second.batchId).toBe(first.batchId)

      const batches = await db.select().from(ingestBatches)
      expect(batches).toHaveLength(1)
      const docs = await db.select().from(ingestBatchDocuments).orderBy(ingestBatchDocuments.sortStart)
      expect(docs.map((d) => d.name)).toEqual(["scan1.png", "scan2.png"])
      expect(docs[1].sortStart).toBeGreaterThan(docs[0].sortStart)

      const [staging] = await db.select().from(noteSets).where(eq(noteSets.id, first.noteSetId))
      expect(staging.title).toBe(STAGING_TITLE)
      expect(staging.uploadingUntil?.getTime()).toBeGreaterThan(Date.now())
      expect(kickProcessing).toHaveBeenCalledTimes(2)
    })

    it("refuses a file type the pipeline cannot read", async () => {
      const result = await receiveBatchFile("test-org", {
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("x"),
      })
      expect(result.accepted).toBe(false)
    })

    it("closes only once the quiet time has passed", async () => {
      const db = connectTestDb()
      const received = await receiveBatchFile("test-org", png("scan1.png"))
      if (!received.accepted) throw new Error("not accepted")

      const early = await closeBatchIfQuiet("test-org")
      expect(early.closed).toBe(false)

      await db
        .update(ingestBatches)
        .set({ quietAt: new Date(Date.now() - 1000) })
        .where(eq(ingestBatches.id, received.batchId))
      const late = await closeBatchIfQuiet("test-org")
      expect(late.closed).toBe(true)
      expect(kickReadyCheck).toHaveBeenCalledWith(received.noteSetId, "test-org")

      const [staging] = await db.select().from(noteSets).where(eq(noteSets.id, received.noteSetId))
      expect(staging.uploadingUntil).toBeNull()

      // The next file starts a new batch.
      const next = await receiveBatchFile("test-org", png("scan2.png"))
      if (!next.accepted) throw new Error("not accepted")
      expect(next.batchId).not.toBe(received.batchId)
    })

    it("defers the staging set while its batch is open", async () => {
      const db = connectTestDb()
      const { batchId, stagingId } = await seedClosedBatch()
      await db.update(ingestBatches).set({ status: "open" }).where(eq(ingestBatches.id, batchId))
      await seedTitledPage(stagingId, 1, "Loch Lomond")

      await startPipelineIfReady(stagingId, "test-org")
      expect(runDedupe).not.toHaveBeenCalled()
      const [batch] = await db.select().from(ingestBatches)
      expect(batch.status).toBe("open")
    })

    it("groups a closed batch into one note set per title", async () => {
      const db = connectTestDb()
      const { batchId, stagingId } = await seedClosedBatch()
      await seedDocument(batchId, "a.pdf", 1)
      const a1 = await seedTitledPage(stagingId, 1, "LOCH LOMOND")
      const a2 = await seedTitledPage(stagingId, 101, "Loch Lomond")
      await seedDocument(batchId, "b.pdf", 201)
      const b1 = await seedTitledPage(stagingId, 201, "Loch Lornond")
      await seedDocument(batchId, "c.pdf", 301)
      // Two part pages agree on the new title: one alone is not a song.
      const c1 = await seedTitledPage(stagingId, 301, "Amazing Grace")
      const c2 = await seedTitledPage(stagingId, 320, "AMAZING GRACE")
      const c3 = await seedTitledPage(stagingId, 350, "") // a slice with no title

      await startPipelineIfReady(stagingId, "test-org")

      const [batch] = await db.select().from(ingestBatches)
      expect(batch.status).toBe("grouped")
      expect(batch.unsortedPages).toBe(0)
      const sets = await db.select().from(noteSets).where(eq(noteSets.ingestBatchId, batchId))
      expect(sets).toHaveLength(2)

      const rows = await db.select({ id: files.id, noteSetId: files.noteSetId }).from(files)
      const setOf = new Map(rows.map((r) => [r.id, r.noteSetId]))
      expect(new Set([a1, a2, b1].map((id) => setOf.get(id)))).toEqual(new Set([stagingId]))
      const other = setOf.get(c1)
      expect(other).not.toBe(stagingId)
      expect(setOf.get(c2)).toBe(other)
      expect(setOf.get(c3)).toBe(other)

      // Stage runs follow their files, and the staging title is cleared.
      const runs = await db.select().from(stageRuns).where(eq(stageRuns.fileId, c1))
      expect(runs.every((r) => r.noteSetId === other)).toBe(true)
      const staging = sets.find((s) => s.id === stagingId)
      expect(staging?.title).toBeNull()
      expect(staging?.uploadingUntil).toBeNull()
      expect(staging?.ingestTitle).toBe("loch lomond")
      // Grouping itself starts no Phase 2; each set's own ready-check does.
      expect(runDedupe).not.toHaveBeenCalled()
    })

    it("counts the sets a batch made toward the org's usage, and an unsorted batch as one", async () => {
      const { batchId, stagingId } = await seedClosedBatch()
      expect(await countNoteSetsUsed("test-org")).toBe(1)
      await seedDocument(batchId, "a.pdf", 1)
      await seedTitledPage(stagingId, 1, "Loch Lomond")
      await seedTitledPage(stagingId, 50, "Loch Lomond")
      await seedDocument(batchId, "b.pdf", 101)
      await seedTitledPage(stagingId, 101, "Amazing Grace")
      await seedTitledPage(stagingId, 150, "Amazing Grace")

      await startPipelineIfReady(stagingId, "test-org")

      expect(await countNoteSetsUsed("test-org")).toBe(2)
      // A set made by hand counts too, and deleting sets gives nothing back.
      await recordNoteSetsCreated("test-org")
      const db = connectTestDb()
      await db.delete(stageRuns)
      await db.delete(files)
      await db.delete(noteSets)
      expect(await countNoteSetsUsed("test-org")).toBe(3)
      expect(await countNoteSetsUsed("other-org")).toBe(0)
    })

    it("mails every member once, when the last set of the batch is done", async () => {
      const db = connectTestDb()
      const { batchId, stagingId } = await seedClosedBatch()
      const existing = await seedNoteSet({ title: "Amazing grace" })
      await db
        .update(ingestBatches)
        .set({
          status: "grouped",
          outcome: [
            { noteSetId: stagingId, kind: "new" },
            { noteSetId: existing, kind: "added" },
          ],
        })
        .where(eq(ingestBatches.id, batchId))
      await db.update(noteSets).set({ pipelineStatus: "done", title: "Loch Lomond" }).where(eq(noteSets.id, stagingId))

      const sent: MailMessage[] = []
      __setMailProviderForTests({ name: "test", send: async (m) => void sent.push(m) })
      const deps = { listMembers: async () => ["a@example.no", "b@example.no"], orgName: async () => "Testkorps" }
      try {
        expect(await maybeNotifyBatch(stagingId, deps)).toBe(false) // the other set is still running
        await db.update(noteSets).set({ pipelineStatus: "done" }).where(eq(noteSets.id, existing))
        expect(await maybeNotifyBatch(existing, deps)).toBe(true)
        expect(await maybeNotifyBatch(stagingId, deps)).toBe(false) // already notified
      } finally {
        __setMailProviderForTests(null)
      }
      expect(sent.map((m) => m.to)).toEqual(["a@example.no", "b@example.no"])
      expect(sent[0].subject).toBe("2 notesett er klare for gjennomgang")
      expect(sent[0].text).toContain("Nye sider i eksisterende notesett")
      expect(sent[0].text).toContain(`/notesett/${existing}`)
    })

    it("does not mail for a drop on the home page", async () => {
      const db = connectTestDb()
      const { batchId, stagingId } = await seedClosedBatch()
      await db
        .update(ingestBatches)
        .set({ status: "grouped", channel: "upload", outcome: [{ noteSetId: stagingId, kind: "new" }] })
        .where(eq(ingestBatches.id, batchId))
      await db.update(noteSets).set({ pipelineStatus: "done" }).where(eq(noteSets.id, stagingId))
      expect(await maybeNotifyBatch(stagingId, { listMembers: async () => ["a@example.no"], orgName: async () => "Testkorps" })).toBe(false)
    })

    it("adds printer scans to the existing note set they belong to", async () => {
      const db = connectTestDb()
      const existing = await seedNoteSet({ title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
      const { batchId, stagingId } = await seedClosedBatch()
      await seedDocument(batchId, "a.pdf", 1)
      const page = await seedTitledPage(stagingId, 1, "LOCH LORNOND", "Arr. Ralph Ford")
      await seedTitledPage(stagingId, 50, "Loch Lomond", "Arr. Ralph Ford")
      await db.insert(emailDeliveries).values({
        id: "d1",
        orgId: "test-org",
        toAddress: "x",
        fromAddress: "y",
        status: "accepted",
        noteSetId: stagingId,
      })

      await startPipelineIfReady(stagingId, "test-org")

      const [row] = await db.select().from(files).where(eq(files.id, page))
      expect(row.noteSetId).toBe(existing)
      // Nothing was left for the staging set, so it is gone, and a delivery
      // row that pointed at it now points where its pages went.
      expect(await db.select().from(noteSets).where(eq(noteSets.id, stagingId))).toHaveLength(0)
      const [delivery] = await db.select().from(emailDeliveries)
      expect(delivery.noteSetId).toBe(existing)
      const [target] = await db.select().from(noteSets).where(eq(noteSets.id, existing))
      expect(target.pagesAddedAt).toBeInstanceOf(Date)
      const [batch] = await db.select().from(ingestBatches)
      expect(batch.outcome).toEqual([{ noteSetId: existing, kind: "added" }])
    })

    it("asks before adding a drop's pages to the existing note set they seem to belong to", async () => {
      const db = connectTestDb()
      const existing = await seedNoteSet({ title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
      const { batchId, stagingId } = await seedClosedBatchWithId("batch-1", "upload")
      await seedDocument(batchId, "a.pdf", 1)
      const page = await seedTitledPage(stagingId, 1, "LOCH LORNOND", "Arr. Ralph Ford")
      await seedTitledPage(stagingId, 50, "Loch Lomond", "Arr. Ralph Ford")

      await startPipelineIfReady(stagingId, "test-org")

      // Same title, same arranger: still not merged. The pages wait as a set
      // of their own in "Trenger tilsyn", with the existing set offered first.
      const [row] = await db.select().from(files).where(eq(files.id, page))
      expect(row.noteSetId).toBe(stagingId)
      const [set] = await db.select().from(noteSets).where(eq(noteSets.id, stagingId))
      expect(set).toMatchObject({ reviewReason: "similar", reviewCandidates: [existing] })
      const [target] = await db.select().from(noteSets).where(eq(noteSets.id, existing))
      expect(target.pagesAddedAt).toBeNull()
      const [batch] = await db.select().from(ingestBatches)
      expect(batch.outcome).toEqual([{ noteSetId: stagingId, kind: "review" }])
    })

    it("marks a set it cannot place for review", async () => {
      const db = connectTestDb()
      await seedNoteSet({ title: "Loch Lomond", arranger: ["Ralph Ford"] })
      await seedNoteSet({ title: "Loch Lomond", arranger: ["Frank Ticheli"] })
      const { batchId, stagingId } = await seedClosedBatch()
      await seedDocument(batchId, "a.pdf", 1)
      await seedTitledPage(stagingId, 1, "Loch Lomond") // two arrangements exist
      await seedTitledPage(stagingId, 50, "Loch Lomond")
      await seedDocument(batchId, "b.pdf", 101)
      await seedTitledPage(stagingId, 101, "Amazing Grace")
      await seedTitledPage(stagingId, 150, "Amazing Grace")
      await seedDocument(batchId, "c.pdf", 201)
      await seedTitledPage(stagingId, 201, "")

      await startPipelineIfReady(stagingId, "test-org")

      const sets = await db.select().from(noteSets).where(eq(noteSets.ingestBatchId, batchId))
      const staging = sets.find((s) => s.id === stagingId)
      expect(staging).toMatchObject({ reviewReason: "ambiguous", ingestTitle: "loch lomond" })
      expect(staging?.reviewCandidates).toHaveLength(2)
      // Amazing Grace is new; the untitled file followed it in scan order.
      const grace = sets.find((s) => s.ingestTitle === "amazing grace")
      expect(grace?.reviewReason).toBeNull()
      const [batch] = await db.select().from(ingestBatches)
      expect(batch.outcome).toEqual([
        { noteSetId: stagingId, kind: "review" },
        { noteSetId: grace?.id, kind: "new" },
      ])
    })

    it("keeps a batch with no readable title at all unsorted, not a set", async () => {
      const db = connectTestDb()
      const { batchId, stagingId } = await seedClosedBatch()
      await seedDocument(batchId, "a.pdf", 1)
      await seedTitledPage(stagingId, 1, "")
      await seedTitledPage(stagingId, 50, "mp")
      await startPipelineIfReady(stagingId, "test-org")
      const [batch] = await db.select().from(ingestBatches)
      expect(batch).toMatchObject({ status: "grouped", unsortedPages: 2, outcome: [] })
      // The staging set stays as the holder of the pages: no review, no analysis.
      const [staging] = await db.select().from(noteSets).where(eq(noteSets.id, stagingId))
      expect(staging.reviewReason).toBeNull()
      expect(staging.pipelineStatus).toBe("file_processing")
      expect(runDedupe).not.toHaveBeenCalled()
      // A later ready-check on the holder does nothing either.
      await startPipelineIfReady(stagingId, "test-org")
      expect(runDedupe).not.toHaveBeenCalled()
      // A single scanned page naming an existing set is placed there, weak as it is.
      const existing = await seedNoteSet({ title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
      const second = await seedClosedBatchWithId("batch-2")
      await seedDocument(second.batchId, "b.pdf", 1)
      const page = await seedTitledPage(second.stagingId, 1, "LOCH LORNOND", "Arr. Ralph Ford")
      await startPipelineIfReady(second.stagingId, "test-org")
      const [row] = await db.select().from(files).where(eq(files.id, page))
      expect(row.noteSetId).toBe(existing)
      // The first batch's untitled pages were sorted together with it, but one
      // weak title does not speak for them: they stay loose in their holder.
      const [first] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, batchId))
      expect(first.unsortedPages).toBe(2)
      expect(await db.select().from(noteSets).where(eq(noteSets.id, stagingId))).toHaveLength(1)
      const inExisting = await db.select().from(files).where(eq(files.noteSetId, existing))
      expect(inExisting).toHaveLength(1)
    })

    it("cuts a multi-song scan into note sets", async () => {
      const db = connectTestDb()
      const { batchId, stagingId } = await seedClosedBatch()
      await seedDocument(batchId, "stack.pdf", 1)
      await seedTitledPage(stagingId, 1, "Loch Lomond")
      await seedTitledPage(stagingId, 101, "Loch Lomond")
      await seedTitledPage(stagingId, 201, "Amazing Grace")
      await seedTitledPage(stagingId, 301, "Amazing Grace")

      await startPipelineIfReady(stagingId, "test-org")

      const sets = await db.select().from(noteSets).where(eq(noteSets.ingestBatchId, batchId))
      expect(sets.map((s) => s.ingestTitle).sort()).toEqual(["amazing grace", "loch lomond"])
    })

    it("closes a home-page drop as soon as the browser says it landed", async () => {
      const db = connectTestDb()
      const batch = await openBatch("test-org", "upload")
      await addBatchFile(batch, png("scan1.png"))
      expect(await closeBatch(batch.id, "test-org")).toBe(true)
      expect(await closeBatch(batch.id, "test-org")).toBe(false)
      expect(kickReadyCheck).toHaveBeenCalledWith(batch.stagingNoteSetId, "test-org")
      const [row] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, batch.id))
      expect(row).toMatchObject({ status: "closed", channel: "upload" })
      // Two drops are two batches, unlike SFTP's one open batch per org.
      const second = await openBatch("test-org", "upload")
      expect(second.id).not.toBe(batch.id)
    })

    it("moves a reviewed set into the set its pages belong to", async () => {
      const db = connectTestDb()
      const target = await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "done" })
      const source = await seedNoteSet({ reviewReason: "no-title", pipelineStatus: "done" })
      const page = await seedTitledPage(source, 1, "")
      await db.insert(stageRuns).values({ id: "ns-run", stage: "analyze", noteSetId: source, status: "done" })
      await db.insert(ingestBatches).values({
        id: "b9",
        orgId: "test-org",
        status: "grouped",
        quietAt: new Date(),
        stagingNoteSetId: source,
        outcome: [{ noteSetId: source, kind: "review" }],
      })

      await mergeNoteSetInto("test-org", source, target)

      const [row] = await db.select().from(files).where(eq(files.id, page))
      expect(row.noteSetId).toBe(target)
      expect(await db.select().from(noteSets).where(eq(noteSets.id, source))).toHaveLength(0)
      expect(await db.select().from(stageRuns).where(eq(stageRuns.id, "ns-run"))).toHaveLength(0)
      const [batch] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, "b9"))
      expect(batch.outcome).toEqual([{ noteSetId: target, kind: "added" }])
      // The target is analyzed again with every page: it shows as processing
      // until that run is done, and the stamp is what makes the check re-run.
      const [merged] = await db.select().from(noteSets).where(eq(noteSets.id, target))
      expect(merged.pipelineStatus).toBe("file_processing")
      expect(merged.pagesAddedAt).not.toBeNull()
      expect(kickReadyCheck).toHaveBeenCalledWith(target, "test-org")
    })

    it("leaves a target mid-analysis in its state; its run re-arms the check", async () => {
      const db = connectTestDb()
      const target = await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "analyzing" })
      const source = await seedNoteSet({ reviewReason: "no-title", pipelineStatus: "done" })
      await seedTitledPage(source, 1, "")

      await mergeNoteSetInto("test-org", source, target)

      const [merged] = await db.select().from(noteSets).where(eq(noteSets.id, target))
      expect(merged.pipelineStatus).toBe("analyzing")
      expect(merged.pagesAddedAt).not.toBeNull()
    })

    it("refuses to move a set that is still being analyzed", async () => {
      const target = await seedNoteSet({ title: "Loch Lomond" })
      const source = await seedNoteSet({ pipelineStatus: "analyzing" })
      await expect(mergeNoteSetInto("test-org", source, target)).rejects.toThrow()
    })

    it("moving a review set into another gives its count back and ends the other's question", async () => {
      const db = connectTestDb()
      await db.insert(orgUsage).values({ orgId: "test-org", noteSetsCreated: 2 })
      // Two halves of one song, each asking about the other.
      const target = await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "done", ingestBatchId: "b1" })
      const source = await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "done", ingestBatchId: "b1" })
      await db
        .update(noteSets)
        .set({ reviewReason: "similar", reviewCandidates: [source] })
        .where(eq(noteSets.id, target))
      await db
        .update(noteSets)
        .set({ reviewReason: "similar", reviewCandidates: [target] })
        .where(eq(noteSets.id, source))

      await mergeNoteSetInto("test-org", source, target)

      const [usage] = await db.select().from(orgUsage).where(eq(orgUsage.orgId, "test-org"))
      expect(usage.noteSetsCreated).toBe(1)
      const [merged] = await db.select().from(noteSets).where(eq(noteSets.id, target))
      expect(merged).toMatchObject({ reviewReason: null, reviewCandidates: null })

      // A set that was not waiting for a decision stays counted.
      const plain = await seedNoteSet({ title: "Amazing Grace", pipelineStatus: "done" })
      await mergeNoteSetInto("test-org", plain, target)
      const [after] = await db.select().from(orgUsage).where(eq(orgUsage.orgId, "test-org"))
      expect(after.noteSetsCreated).toBe(1)
    })

    it("after analysis, merges a printer scan's song grouping split into the set with most pages", async () => {
      const db = connectTestDb()
      const title = "Et lys imot mørketida"
      const big = await seedNoteSet({ title, ingestBatchId: "b1", pipelineStatus: "done" })
      const small = await seedNoteSet({ title, ingestBatchId: "b1", pipelineStatus: "done" })
      await seedTitledPage(big, 1, "")
      await seedTitledPage(big, 2, "")
      const moved = await seedTitledPage(small, 3, "")
      await db.insert(ingestBatches).values({
        id: "b1",
        orgId: "test-org",
        channel: "sftp",
        status: "grouped",
        quietAt: new Date(),
        stagingNoteSetId: big,
        outcome: [
          { noteSetId: big, kind: "new" },
          { noteSetId: small, kind: "new" },
        ],
      })

      expect(await checkForDuplicateSet(small, "test-org")).toBe("merged")

      const [row] = await db.select().from(files).where(eq(files.id, moved))
      expect(row.noteSetId).toBe(big)
      expect(await db.select().from(noteSets).where(eq(noteSets.id, small))).toHaveLength(0)
      const [batch] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, "b1"))
      expect(batch.outcome).toEqual([{ noteSetId: big, kind: "new" }])
    })

    it("after analysis, leaves a printer scan's split alone while the archive sync holds one of the sets", async () => {
      const db = connectTestDb()
      const title = "Et lys imot mørketida"
      const big = await seedNoteSet({ title, ingestBatchId: "b1", pipelineStatus: "done", externalIngestStatus: "queued" })
      const small = await seedNoteSet({ title, ingestBatchId: "b1", pipelineStatus: "done" })
      const page = await seedTitledPage(small, 3, "")
      await db.insert(ingestBatches).values({
        id: "b1",
        orgId: "test-org",
        channel: "sftp",
        status: "grouped",
        quietAt: new Date(),
        stagingNoteSetId: big,
        outcome: [
          { noteSetId: big, kind: "new" },
          { noteSetId: small, kind: "new" },
        ],
      })

      expect(await checkForDuplicateSet(small, "test-org")).toBe("review")
      const [row] = await db.select().from(files).where(eq(files.id, page))
      expect(row.noteSetId).toBe(small)
      const [set] = await db.select().from(noteSets).where(eq(noteSets.id, small))
      expect(set).toMatchObject({ reviewReason: "similar", reviewCandidates: [big] })
    })

    it("after analysis, a merged printer scan still asks about a like set from elsewhere", async () => {
      const db = connectTestDb()
      const title = "Et lys imot mørketida"
      const old = await seedNoteSet({ title, pipelineStatus: "done" })
      const big = await seedNoteSet({ title, ingestBatchId: "b1", pipelineStatus: "done" })
      const small = await seedNoteSet({ title, ingestBatchId: "b1", pipelineStatus: "done" })
      await seedTitledPage(big, 1, "")
      await seedTitledPage(big, 2, "")
      await seedTitledPage(small, 3, "")
      await db.insert(ingestBatches).values({
        id: "b1",
        orgId: "test-org",
        channel: "sftp",
        status: "grouped",
        quietAt: new Date(),
        stagingNoteSetId: big,
        outcome: [
          { noteSetId: big, kind: "new" },
          { noteSetId: small, kind: "new" },
        ],
      })

      expect(await checkForDuplicateSet(small, "test-org")).toBe("merged")
      expect(await db.select().from(noteSets).where(eq(noteSets.id, small))).toHaveLength(0)
      const [merged] = await db.select().from(noteSets).where(eq(noteSets.id, big))
      expect(merged).toMatchObject({ reviewReason: "similar", reviewCandidates: [old] })
      const [batch] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, "b1"))
      expect(batch.outcome).toEqual([{ noteSetId: big, kind: "review" }])
    })

    it("after analysis, asks about a drop's song grouping split instead of merging it", async () => {
      const db = connectTestDb()
      const title = "Et lys imot mørketida"
      const arranger = ["Håkon Esplo"]
      // Same batch, same title, same arranger: still a person's call.
      const big = await seedNoteSet({ title, arranger, ingestBatchId: "b1", pipelineStatus: "done" })
      const small = await seedNoteSet({ title, arranger, ingestBatchId: "b1", pipelineStatus: "done" })
      await seedTitledPage(big, 1, "")
      await seedTitledPage(big, 2, "")
      const page = await seedTitledPage(small, 3, "")
      await db.insert(ingestBatches).values({
        id: "b1",
        orgId: "test-org",
        channel: "upload",
        status: "grouped",
        quietAt: new Date(),
        stagingNoteSetId: big,
        outcome: [
          { noteSetId: big, kind: "new" },
          { noteSetId: small, kind: "new" },
        ],
      })

      expect(await checkForDuplicateSet(small, "test-org")).toBe("review")

      const [row] = await db.select().from(files).where(eq(files.id, page))
      expect(row.noteSetId).toBe(small)
      const [set] = await db.select().from(noteSets).where(eq(noteSets.id, small))
      expect(set).toMatchObject({ reviewReason: "similar", reviewCandidates: [big] })
      const [batch] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, "b1"))
      expect(batch.outcome).toEqual([
        { noteSetId: big, kind: "new" },
        { noteSetId: small, kind: "review" },
      ])
    })

    it("after analysis, sends a set like one from elsewhere to review, once", async () => {
      const db = connectTestDb()
      const old = await seedNoteSet({ title: "Eliot Morketida", arranger: ["Haukson Esplo"], pipelineStatus: "done" })
      const fresh = await seedNoteSet({
        title: "Et lys imot mørketida",
        arranger: ["Haakon Esplo"],
        ingestBatchId: "b2",
        pipelineStatus: "done",
      })
      await db.insert(ingestBatches).values({
        id: "b2",
        orgId: "test-org",
        status: "grouped",
        quietAt: new Date(),
        stagingNoteSetId: fresh,
        outcome: [{ noteSetId: fresh, kind: "new" }],
      })

      expect(await checkForDuplicateSet(fresh, "test-org")).toBe("review")
      const [row] = await db.select().from(noteSets).where(eq(noteSets.id, fresh))
      expect(row).toMatchObject({ reviewReason: "similar", reviewCandidates: [old] })
      const [batch] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, "b2"))
      expect(batch.outcome).toEqual([{ noteSetId: fresh, kind: "review" }])

      // "Behold som nytt notesett", then a re-analysis: not asked again.
      await db.update(noteSets).set({ reviewReason: null }).where(eq(noteSets.id, fresh))
      expect(await checkForDuplicateSet(fresh, "test-org")).toBe("none")
    })

    it("after analysis, leaves sets that did not come from a batch alone", async () => {
      await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "done" })
      const manual = await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "done" })
      expect(await checkForDuplicateSet(manual, "test-org")).toBe("none")
    })

    it("stamps every page with the uploaded file it came from", async () => {
      const db = connectTestDb()
      const received = await receiveBatchFile("test-org", png("scan1.png"))
      if (!received.accepted) throw new Error("not accepted")
      const [document] = await db.select().from(ingestBatchDocuments)
      const pages = await db.select().from(files).where(eq(files.noteSetId, received.noteSetId))
      expect(pages).toHaveLength(1)
      expect(pages[0].batchDocumentId).toBe(document.id)
    })

    it("sweeps: closes a quiet batch, re-fires a stale closed one, leaves a fresh one alone", async () => {
      const db = connectTestDb()
      const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000)

      // Open past its quiet time: the gateway's timer was lost.
      const quiet = await receiveBatchFile("test-org", png("scan1.png"))
      if (!quiet.accepted) throw new Error("not accepted")
      await db.update(ingestBatches).set({ quietAt: minutesAgo(1) }).where(eq(ingestBatches.id, quiet.batchId))

      // Closed long ago, never grouped: the poke at the worker was lost.
      const staleStaging = await seedNoteSet({ title: STAGING_TITLE, orgId: "other-org" })
      await db.insert(ingestBatches).values({
        id: "stale",
        orgId: "other-org",
        status: "closed",
        quietAt: minutesAgo(5),
        closedAt: minutesAgo(3),
        stagingNoteSetId: staleStaging,
      })

      // Closed a moment ago: its poke is still in flight, leave it.
      const freshStaging = await seedNoteSet({ title: STAGING_TITLE })
      await db.insert(ingestBatches).values({
        id: "fresh",
        orgId: "test-org",
        status: "closed",
        channel: "upload",
        quietAt: minutesAgo(1),
        closedAt: new Date(),
        stagingNoteSetId: freshStaging,
      })

      kickReadyCheck.mockClear()
      const result = await sweepBatches()
      expect(result).toEqual({ closed: 1, regrouped: 1, reanalyzed: 0 })
      const [wasQuiet] = await db.select().from(ingestBatches).where(eq(ingestBatches.id, quiet.batchId))
      expect(wasQuiet.status).toBe("closed")
      expect(kickReadyCheck).toHaveBeenCalledWith(quiet.noteSetId, "test-org")
      expect(kickReadyCheck).toHaveBeenCalledWith(staleStaging, "other-org")
      expect(kickReadyCheck).not.toHaveBeenCalledWith(freshStaging, "test-org")
    })

    it("sweeps: re-fires the analysis of a grouped batch's set that never ran", async () => {
      const db = connectTestDb()
      const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000)
      const stuck = await seedNoteSet({ pipelineStatus: "file_processing", updatedAt: minutesAgo(3) })
      await seedFile({ noteSetId: stuck, status: "done" })
      const busy = await seedNoteSet({ pipelineStatus: "file_processing", updatedAt: minutesAgo(3) })
      await seedFile({ noteSetId: busy, status: "processing", claimedAt: new Date() })
      const done = await seedNoteSet({ pipelineStatus: "done", updatedAt: minutesAgo(3) })
      await db.insert(ingestBatches).values({
        id: "g1",
        orgId: "test-org",
        status: "grouped",
        channel: "sftp",
        quietAt: minutesAgo(10),
        groupedAt: minutesAgo(3),
        stagingNoteSetId: stuck,
        outcome: [
          { noteSetId: stuck, kind: "new" },
          { noteSetId: busy, kind: "new" },
          { noteSetId: done, kind: "added" },
        ],
      })

      kickReadyCheck.mockClear()
      const result = await sweepBatches()
      // The batch still owes its email, so the done set is re-checked too
      // (a no-op when nothing changed); the busy one is left to its drain.
      expect(result).toEqual({ closed: 0, regrouped: 0, reanalyzed: 2 })
      expect(kickReadyCheck).toHaveBeenCalledWith(stuck, "test-org")
      expect(kickReadyCheck).toHaveBeenCalledWith(done, "test-org")
      expect(kickReadyCheck).not.toHaveBeenCalledWith(busy, "test-org")

      // Once notified, only a set that never ran is re-fired.
      await db.update(ingestBatches).set({ notifiedAt: new Date() }).where(eq(ingestBatches.id, "g1"))
      kickReadyCheck.mockClear()
      expect((await sweepBatches()).reanalyzed).toBe(1)
      expect(kickReadyCheck).toHaveBeenCalledWith(stuck, "test-org")
    })

    it("puts a failed page back in the queue", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const failed = await seedFile({
        noteSetId,
        status: "failed",
        withStages: true,
        claimedAt: new Date(),
        staleClaims: MAX_PAGE_CRASHES - 1,
      })
      await db.update(stageRuns).set({ status: "failed", error: "boom" }).where(eq(stageRuns.fileId, failed))
      const fine = await seedFile({ noteSetId, status: "done" })

      expect(await resetFailedFile(failed)).toBe(noteSetId)
      expect(await resetFailedFile(fine)).toBeNull()

      const [row] = await db.select().from(files).where(eq(files.id, failed))
      expect(row.status).toBe("pending")
      expect(row.claimedAt).toBeNull()
      // A retry by hand gets all its tries again.
      expect(row.staleClaims).toBe(0)
      const stages = await db.select().from(stageRuns).where(eq(stageRuns.fileId, failed))
      expect(stages.every((s) => s.status === "pending" && s.error === null)).toBe(true)
    })

    it("checks an SFTP login against its hash", async () => {
      const login = await issueSftpPassword("test-org")
      expect(await verifySftpLogin(login.username, login.password)).toBe("test-org")
      expect(await verifySftpLogin(login.username, "wrong")).toBeNull()

      const rotated = await issueSftpPassword("test-org")
      expect(rotated.username).toBe(login.username)
      expect(await verifySftpLogin(login.username, login.password)).toBeNull()
      expect(await verifySftpLogin(rotated.username, rotated.password)).toBe("test-org")
    })
  })

  // The two facts the note set status (lib/note-set-status.ts) reads from the
  // database: the stored voice summary and when the content last changed.
  describe("note set status facts", () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 9, 16, 12, minutes))

    it("stores what the voice validation finds, ignoring ignored and duplicate pages", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet({
        pipelineStatus: "done",
        expectedInstruments: [
          { name: "Flute", key: "", voice: 1, source: "overview" },
          { name: "Tuba", key: "", voice: 1, source: "overview" },
        ],
      })
      const flute = await seedFile({ noteSetId, status: "done" })
      const tuba = await seedFile({ noteSetId, status: "done" })
      await db
        .update(files)
        .set({ pageCategory: "instrument", assignedInstrument: { name: "Flute", key: "", voice: 1 } })
        .where(eq(files.id, flute))
      // The only Tuba scan is ignored, so the voice still counts as missing.
      await db
        .update(files)
        .set({
          pageCategory: "instrument",
          assignedInstrument: { name: "Tuba", key: "", voice: 1 },
          ignoredAt: new Date(),
        })
        .where(eq(files.id, tuba))

      const summary = await refreshVoiceSummary(noteSetId)
      expect(summary).toEqual({ found: 1, total: 2, missing: ["Tuba"], short: [], hasOverview: true, unplaced: 0 })
      const row = await db.query.noteSets.findFirst({ where: eq(noteSets.id, noteSetId) })
      expect(row?.voiceSummary).toEqual(summary)

      // Un-ignoring the Tuba scan and refreshing completes the set.
      await db.update(files).set({ ignoredAt: null }).where(eq(files.id, tuba))
      expect(await refreshVoiceSummary(noteSetId)).toMatchObject({ found: 2, total: 2, missing: [] })
    })

    it("stores how many pages have no voice", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet({
        pipelineStatus: "done",
        expectedInstruments: [{ name: "Flute", key: "", voice: 1, source: "overview" }],
      })
      const seed = () => seedFile({ noteSetId, status: "done" })
      const [flute, cover, list, sideways, offVoice, ignored, older] = [
        await seed(), await seed(), await seed(), await seed(), await seed(), await seed(), await seed(),
      ]
      const setFile = (id: string, values: Partial<typeof files.$inferInsert>) =>
        db.update(files).set(values).where(eq(files.id, id))
      await setFile(flute, { pageCategory: "instrument", assignedInstrument: { name: "Flute", key: "", voice: 1 } })
      await setFile(cover, { pageCategory: "cover" })
      await setFile(list, { pageCategory: "overview" })
      // `sideways` keeps no category at all, like a page analysis could not read.
      await setFile(offVoice, { pageCategory: null, pageCategorySource: "manual" })
      await setFile(ignored, { ignoredAt: new Date() })
      await setFile(older, { duplicateOfId: sideways })

      const summary = await refreshVoiceSummary(noteSetId)
      // The set is complete all the same: the count is a warning only.
      expect(summary).toEqual({ found: 1, total: 1, missing: [], short: [], hasOverview: true, unplaced: 2 })
      const row = await db.query.noteSets.findFirst({ where: eq(noteSets.id, noteSetId) })
      expect(parseVoiceSummary(row?.voiceSummary)).toEqual(summary)

      // Giving one of them a voice and refreshing lowers the count.
      await setFile(sideways, { pageCategory: "instrument", assignedInstrument: { name: "Flute", key: "", voice: 1 } })
      expect(await refreshVoiceSummary(noteSetId)).toMatchObject({ unplaced: 1 })
    })

    it("refreshes a summary stored before the count existed, once", async () => {
      const db = connectTestDb()
      const old = { found: 1, total: 1, missing: [], short: [], hasOverview: false }
      const stale = await seedNoteSet({ pipelineStatus: "done" })
      const never = await seedNoteSet({ pipelineStatus: "done" })
      const running = await seedNoteSet({ pipelineStatus: "analyzing" })
      await db.update(noteSets).set({ voiceSummary: old }).where(eq(noteSets.id, stale))
      await db.update(noteSets).set({ voiceSummary: old }).where(eq(noteSets.id, running))
      await seedFile({ noteSetId: stale, status: "done" })

      expect(await backfillVoiceSummaries()).toBe(2)
      const read = async (id: string) =>
        (await db.query.noteSets.findFirst({ where: eq(noteSets.id, id) }))?.voiceSummary
      expect(await read(stale)).toMatchObject({ unplaced: 1 })
      expect(await read(never)).toMatchObject({ unplaced: 0 })
      expect(await read(running)).toEqual(old)
      expect(await backfillVoiceSummaries()).toBe(0)
    })

    it("finds the newest page that is not ignored", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      expect(await latestPageAt(noteSetId)).toBeNull()
      const a = await seedFile({ noteSetId })
      const b = await seedFile({ noteSetId })
      await db.update(files).set({ createdAt: at(1) }).where(eq(files.id, a))
      await db.update(files).set({ createdAt: at(5), ignoredAt: new Date() }).where(eq(files.id, b))
      expect(await latestPageAt(noteSetId)).toEqual(at(1))
      await db.update(files).set({ ignoredAt: null }).where(eq(files.id, b))
      expect(await latestPageAt(noteSetId)).toEqual(at(5))
    })

    it("treats an approval as current until a page arrives after it", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const a = await seedFile({ noteSetId })
      await db.update(files).set({ createdAt: at(1) }).where(eq(files.id, a))
      const set = { id: noteSetId, approvedAt: at(3), pagesAddedAt: null }
      expect(await isApprovalCurrent({ ...set, approvedAt: null })).toBe(false)
      expect(await isApprovalCurrent(set)).toBe(true)
      // Sorted in after the sign-off.
      expect(await isApprovalCurrent({ ...set, pagesAddedAt: at(4) })).toBe(false)
      // Dropped straight onto the set after the sign-off.
      const b = await seedFile({ noteSetId })
      await db.update(files).set({ createdAt: at(6) }).where(eq(files.id, b))
      expect(await isApprovalCurrent(set)).toBe(false)
    })
  })
})
