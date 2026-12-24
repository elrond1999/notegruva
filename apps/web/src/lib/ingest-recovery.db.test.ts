import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import {
  hasTestDb,
  connectTestDb,
  disconnectTestDb,
  resetDb,
  seedNoteSet,
  seedFile,
} from "../test/db.js"
import { files, ingestBatches, noteSets, stageRuns } from "../db/schema.js"
import type { BlobStorage } from "../lib/storage/types.js"

// Phase 2 itself is not under test, only whether it is started.
const runDedupe = vi.fn(async () => {})
vi.mock("@/lib/run-dedupe", () => ({ runDedupe }))

// The sweep's kicks would fan out claims to real workers.
const kickProcessing = vi.fn(async () => ({ mode: "idle" as const, pending: 0 }))
const kickReadyCheck = vi.fn()
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickProcessing, kickReadyCheck }))

const { drainQueue } = await import("./ingest-queue.js")
const { startPipelineIfReady, isDeadRun, PHASE2_STALE_MS, __clearSettleTimersForTests } =
  await import("./note-set-ready.js")
const { sweepUnfinished, hasRecentIngestWork } = await import("./ingest-recovery.js")
const { beginShutdown, isShuttingDown, __resetShutdownForTests } = await import("./shutdown.js")

const noStorage = {
  read: async () => Buffer.alloc(0),
  upload: async () => "",
} as unknown as BlobStorage

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000)

async function seedPhase2(noteSetId: string, status: "processing" | "failed", touchedAt: Date) {
  const db = connectTestDb()
  const rows = [
    { stage: "dedupe", status },
    { stage: "analyze", status: "blocked" as const },
    { stage: "store", status: "blocked" as const },
  ]
  for (const row of rows) {
    await db.insert(stageRuns).values({
      id: `${row.stage}-${noteSetId}`,
      noteSetId,
      ...row,
      createdAt: touchedAt,
      updatedAt: touchedAt,
    })
  }
}

async function seedDoneFile(noteSetId: string, updatedAt: Date): Promise<string> {
  const db = connectTestDb()
  const id = await seedFile({ noteSetId, status: "done", withStages: true })
  await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))
  await db.update(files).set({ updatedAt }).where(eq(files.id, id))
  return id
}

describe("isDeadRun", () => {
  const now = Date.now()
  const old = new Date(now - PHASE2_STALE_MS - 1_000)
  const fresh = new Date(now - 1_000)

  it("calls an untouched active run dead", () => {
    expect(isDeadRun([{ status: "processing", updatedAt: old }, { status: "blocked", updatedAt: old }], now)).toBe(true)
  })

  it("keeps a run that heartbeats", () => {
    expect(isDeadRun([{ status: "processing", updatedAt: fresh }, { status: "blocked", updatedAt: old }], now)).toBe(false)
  })

  it("leaves a failed run for an explicit re-run", () => {
    expect(isDeadRun([{ status: "failed", updatedAt: old }, { status: "blocked", updatedAt: old }], now)).toBe(false)
  })

  it("leaves a finished run alone", () => {
    expect(isDeadRun([{ status: "done", updatedAt: old }], now)).toBe(false)
  })
})

describe.skipIf(!hasTestDb)("deploys and shutdown (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    runDedupe.mockClear()
    kickProcessing.mockClear()
    kickReadyCheck.mockClear()
    __clearSettleTimersForTests()
    __resetShutdownForTests()
    await resetDb()
  })
  afterEach(() => {
    __clearSettleTimersForTests()
    __resetShutdownForTests()
  })

  describe("drain on the stop signal", () => {
    it("takes no pages once the machine is stopping", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      for (let i = 0; i < 3; i++) await seedFile({ noteSetId, sortOrder: i })
      await beginShutdown(0)

      const result = await drainQueue(noteSetId, noStorage, {
        processFile: async () => {
          throw new Error("must not run")
        },
      })

      expect(result).toEqual({ claimed: 0, failed: 0 })
      const rows = await db.select().from(files).where(eq(files.noteSetId, noteSetId))
      expect(rows.every((r) => r.status === "pending")).toBe(true)
    })

    it("hands a page that cannot finish back to the queue instead of failing it", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const first = await seedFile({ noteSetId, sortOrder: 0 })
      const second = await seedFile({ noteSetId, sortOrder: 1 })

      const result = await drainQueue(noteSetId, noStorage, {
        batchSize: 1,
        processFile: async () => {
          // The signal arrives mid-page; the hook waits until shortly before
          // the deadline, hands the page back, and then the process dies.
          await beginShutdown(5_500)
          throw new Error("killed")
        },
      })

      expect(isShuttingDown()).toBe(true)
      expect(result).toEqual({ claimed: 0, failed: 0 })
      const [a] = await db.select().from(files).where(eq(files.id, first))
      expect(a.status).toBe("pending")
      expect(a.claimedAt).toBeNull()
      expect(a.errorMessage).toBeNull()
      const [b] = await db.select().from(files).where(eq(files.id, second))
      expect(b.status).toBe("pending")
    })

    it("lets a page that finishes in time stay done", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const only = await seedFile({ noteSetId })

      let stopping: Promise<void> = Promise.resolve()
      await drainQueue(noteSetId, noStorage, {
        processFile: async (file) => {
          stopping = beginShutdown(10_000)
          await db.update(files).set({ status: "done" }).where(eq(files.id, file.id))
        },
      })
      await stopping

      const [row] = await db.select().from(files).where(eq(files.id, only))
      expect(row.status).toBe("done")
    })
  })

  describe("Phase 2 whose machine died", () => {
    it("runs it again", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "deduping" })
      await seedDoneFile(noteSetId, minutesAgo(10))
      await seedPhase2(noteSetId, "processing", minutesAgo(5))

      await startPipelineIfReady(noteSetId, "test-org")

      expect(runDedupe).toHaveBeenCalledTimes(1)
      const db = connectTestDb()
      const rows = await db.query.stageRuns.findMany({
        where: (sr, { and, eq, isNull }) => and(eq(sr.noteSetId, noteSetId), isNull(sr.fileId)),
      })
      expect(rows.map((r) => r.stage).sort()).toEqual(["analyze", "dedupe", "store"])
      expect(rows.every((r) => r.createdAt > minutesAgo(1))).toBe(true)
    })

    it("leaves a run that still heartbeats", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "deduping" })
      await seedDoneFile(noteSetId, minutesAgo(10))
      await seedPhase2(noteSetId, "processing", minutesAgo(0.5))

      await startPipelineIfReady(noteSetId, "test-org")

      expect(runDedupe).not.toHaveBeenCalled()
    })

    it("leaves a failed run for an explicit re-run", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "failed" })
      await seedDoneFile(noteSetId, minutesAgo(10))
      await seedPhase2(noteSetId, "failed", minutesAgo(5))

      await startPipelineIfReady(noteSetId, "test-org")

      expect(runDedupe).not.toHaveBeenCalled()
    })

    it("starts nothing on a stopping machine", async () => {
      const noteSetId = await seedNoteSet()
      await seedDoneFile(noteSetId, minutesAgo(10))
      await beginShutdown(0)

      await startPipelineIfReady(noteSetId, "test-org")

      expect(runDedupe).not.toHaveBeenCalled()
    })

    it("leaves a set the Styreportalen sync holds alone", async () => {
      for (const status of ["queued", "running"] as const) {
        const noteSetId = await seedNoteSet({ pipelineStatus: "deduping", externalIngestStatus: status })
        await seedDoneFile(noteSetId, minutesAgo(10))
        await seedPhase2(noteSetId, "processing", minutesAgo(5))

        await startPipelineIfReady(noteSetId, "test-org")

        expect(runDedupe).not.toHaveBeenCalled()
      }
    })
  })

  describe("sweepUnfinished", () => {
    it("re-kicks a set whose pages nobody drains", async () => {
      const db = connectTestDb()
      const idle = await seedNoteSet()
      const stuck = await seedFile({ noteSetId: idle })
      await db.update(files).set({ updatedAt: minutesAgo(5) }).where(eq(files.id, stuck))
      const busy = await seedNoteSet()
      await seedFile({ noteSetId: busy })

      const result = await sweepUnfinished()

      expect(result.pages).toBe(1)
      expect(kickProcessing).toHaveBeenCalledTimes(1)
      expect(kickProcessing).toHaveBeenCalledWith(idle, "test-org")
    })

    it("re-kicks every set with queued pages right after a deploy", async () => {
      const noteSetId = await seedNoteSet()
      await seedFile({ noteSetId })

      expect((await sweepUnfinished({ idleMs: 0 })).pages).toBe(1)
      expect(kickProcessing).toHaveBeenCalledWith(noteSetId, "test-org")
    })

    it("re-kicks a page whose claim went stale", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const page = await seedFile({ noteSetId, status: "processing", claimedAt: minutesAgo(10) })
      await db.update(files).set({ updatedAt: minutesAgo(10) }).where(eq(files.id, page))

      expect((await sweepUnfinished()).pages).toBe(1)
    })

    it("re-kicks a processing page with no claim that nobody touched", async () => {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      const page = await seedFile({ noteSetId, status: "processing", claimedAt: null })
      await db.update(files).set({ updatedAt: minutesAgo(10) }).where(eq(files.id, page))

      expect((await sweepUnfinished()).pages).toBe(1)
    })

    it("leaves a page another machine is working on", async () => {
      const noteSetId = await seedNoteSet()
      await seedFile({ noteSetId, status: "processing", claimedAt: new Date() })

      expect((await sweepUnfinished({ idleMs: 0 })).pages).toBe(0)
    })

    it("re-fires a dead Phase 2 but not a failed or live one", async () => {
      const dead = await seedNoteSet({ pipelineStatus: "analyzing" })
      await seedDoneFile(dead, minutesAgo(10))
      await seedPhase2(dead, "processing", minutesAgo(5))
      const failed = await seedNoteSet({ pipelineStatus: "failed" })
      await seedDoneFile(failed, minutesAgo(10))
      await seedPhase2(failed, "failed", minutesAgo(5))
      const live = await seedNoteSet({ pipelineStatus: "analyzing" })
      await seedDoneFile(live, minutesAgo(10))
      await seedPhase2(live, "processing", minutesAgo(0.5))

      const result = await sweepUnfinished()

      expect(result.phase2).toBe(1)
      expect(kickReadyCheck).toHaveBeenCalledWith(dead, "test-org")
      expect(kickReadyCheck).not.toHaveBeenCalledWith(failed, "test-org")
      expect(kickReadyCheck).not.toHaveBeenCalledWith(live, "test-org")
    })

    it("fires Phase 2 for a set whose settle timer died", async () => {
      const lost = await seedNoteSet()
      await seedDoneFile(lost, minutesAgo(5))
      const settling = await seedNoteSet()
      await seedDoneFile(settling, new Date())

      const result = await sweepUnfinished()

      expect(result.lostPokes).toBe(1)
      expect(kickReadyCheck).toHaveBeenCalledWith(lost, "test-org")
      expect(kickReadyCheck).not.toHaveBeenCalledWith(settling, "test-org")
    })

    it("fires the re-analysis of a set that pages were moved into", async () => {
      const db = connectTestDb()
      const seedFinished = async (stampedAt: Date | null) => {
        const id = await seedNoteSet()
        await seedDoneFile(id, minutesAgo(600))
        await seedPhase2(id, "processing", minutesAgo(600))
        await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.noteSetId, id))
        await db
          .update(noteSets)
          .set({ pipelineStatus: stampedAt ? "file_processing" : "done", pagesAddedAt: stampedAt })
          .where(eq(noteSets.id, id))
        return id
      }
      const stuck = await seedFinished(minutesAgo(50))
      const justMoved = await seedFinished(new Date())
      const finished = await seedFinished(null)

      const result = await sweepUnfinished()

      expect(result.lostPokes).toBe(1)
      expect(kickReadyCheck).toHaveBeenCalledWith(stuck, "test-org")
      expect(kickReadyCheck).not.toHaveBeenCalledWith(justMoved, "test-org")
      expect(kickReadyCheck).not.toHaveBeenCalledWith(finished, "test-org")
    })

    it("leaves a batch's staging set to the batch sweep", async () => {
      const db = connectTestDb()
      const staging = await seedNoteSet()
      await seedDoneFile(staging, minutesAgo(5))
      await db.insert(ingestBatches).values({
        id: "batch-1",
        orgId: "test-org",
        channel: "sftp",
        stagingNoteSetId: staging,
        quietAt: minutesAgo(1),
      })

      expect((await sweepUnfinished()).lostPokes).toBe(0)
    })
  })

  describe("hasRecentIngestWork", () => {
    async function seedOldSet(): Promise<string> {
      const db = connectTestDb()
      const noteSetId = await seedNoteSet()
      await seedDoneFile(noteSetId, minutesAgo(60))
      await db.update(noteSets).set({ updatedAt: minutesAgo(60) }).where(eq(noteSets.id, noteSetId))
      await db.update(stageRuns).set({ updatedAt: minutesAgo(60) })
      return noteSetId
    }

    it("is idle when nothing changed lately, so the gateway can back off", async () => {
      await seedOldSet()
      expect(await hasRecentIngestWork()).toBe(false)
    })

    it("is busy while a page changed lately", async () => {
      const db = connectTestDb()
      const noteSetId = await seedOldSet()
      await db.update(files).set({ updatedAt: minutesAgo(1) }).where(eq(files.noteSetId, noteSetId))
      expect(await hasRecentIngestWork()).toBe(true)
    })

    it("is busy while a batch is open, however old", async () => {
      const db = connectTestDb()
      const staging = await seedOldSet()
      await db.insert(ingestBatches).values({
        id: "batch-1",
        orgId: "test-org",
        channel: "sftp",
        stagingNoteSetId: staging,
        quietAt: minutesAgo(30),
        createdAt: minutesAgo(60),
      })
      expect(await hasRecentIngestWork()).toBe(true)
    })
  })
})
