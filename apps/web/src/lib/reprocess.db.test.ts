import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { and, eq, isNull } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, noteSets, stageRuns } from "../db/schema.js"

// Phase 2 itself is not under test.
vi.mock("@/lib/run-dedupe", () => ({ runDedupe: vi.fn(async () => {}) }))
const kickReadyCheck = vi.fn()
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck }))

const { abortNoteSetProcessing, rerunNoteSetPipeline } = await import("./reprocess.js")

describe.skipIf(!hasTestDb)("rerunNoteSetPipeline (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    kickReadyCheck.mockClear()
  })

  it("resets the set and has a worker run Phase 2, not this process", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedFile({ noteSetId, status: "done" })
    await db.insert(stageRuns).values({ id: `analyze-${noteSetId}`, stage: "analyze", noteSetId, status: "done" })

    await rerunNoteSetPipeline(noteSetId, "test-org")

    expect(kickReadyCheck).toHaveBeenCalledWith(noteSetId, "test-org")
    const [set] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
    expect(set.pipelineStatus).toBe("file_processing")
    const setStages = await db
      .select()
      .from(stageRuns)
      .where(and(eq(stageRuns.noteSetId, noteSetId), isNull(stageRuns.fileId)))
    expect(setStages).toEqual([])
  })
})

describe.skipIf(!hasTestDb)("abortNoteSetProcessing (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("stops unfinished pages, keeping an earlier result where there is one", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "file_processing" })
    const reextracted = await seedFile({ noteSetId, status: "processing", claimedAt: null, withStages: true })
    await db
      .update(stageRuns)
      .set({ status: "processing", result: { ocrText: "Trumpet 1" } })
      .where(eq(stageRuns.fileId, reextracted))
    const neverRan = await seedFile({ noteSetId, status: "pending", withStages: true })
    const finished = await seedFile({ noteSetId, status: "done" })

    expect(await abortNoteSetProcessing(noteSetId, "test-org")).toBe(2)

    const rows = await db.select().from(files).where(eq(files.noteSetId, noteSetId))
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
    expect(byId[reextracted].status).toBe("done")
    expect(byId[neverRan].status).toBe("failed")
    expect(byId[neverRan].errorMessage).toBe("Avbrutt")
    expect(byId[finished].status).toBe("done")

    const restoredStages = await db.select().from(stageRuns).where(eq(stageRuns.fileId, reextracted))
    expect(restoredStages.every((s) => s.status === "done")).toBe(true)
    const stoppedStages = await db.select().from(stageRuns).where(eq(stageRuns.fileId, neverRan))
    expect(stoppedStages.every((s) => s.status === "failed")).toBe(true)
  })

  it("fails the running Phase 2 and the set, so nothing starts again on its own", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "analyzing" })
    await seedFile({ noteSetId, status: "done" })
    for (const [stage, status] of [["dedupe", "done"], ["analyze", "processing"], ["store", "blocked"]] as const) {
      await db.insert(stageRuns).values({ id: `${stage}-${noteSetId}`, stage, noteSetId, status })
    }

    await abortNoteSetProcessing(noteSetId, "test-org")

    const stages = await db
      .select()
      .from(stageRuns)
      .where(and(eq(stageRuns.noteSetId, noteSetId), isNull(stageRuns.fileId)))
    const status = Object.fromEntries(stages.map((s) => [s.stage, s.status]))
    expect(status).toEqual({ dedupe: "done", analyze: "failed", store: "blocked" })
    const [set] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
    expect(set.pipelineStatus).toBe("failed")
    expect(set.abortRequested).toBeInstanceOf(Date)
  })

  it("leaves another org's set alone", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "file_processing" })
    const page = await seedFile({ noteSetId, status: "pending" })

    expect(await abortNoteSetProcessing(noteSetId, "other-org")).toBe(0)

    const [row] = await db.select().from(files).where(eq(files.id, page))
    expect(row.status).toBe("pending")
    const [set] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
    expect(set.pipelineStatus).toBe("file_processing")
  })
})
