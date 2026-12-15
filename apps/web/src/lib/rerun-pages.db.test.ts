import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, stageRuns } from "../db/schema.js"
import type { BlobStorage } from "./storage/types.js"

// The worker's reads are not under test, only which one a claimed page gets.
const recoverScannerPage = vi.fn()
vi.mock("@/lib/source-cache", () => ({ recoverScannerPage }))
const processAndStore = vi.fn(async () => {})
const processExtractOnly = vi.fn(async () => {})
const preparePageAndStore = vi.fn(async () => {})
vi.mock("@/lib/process-and-store", () => ({ processAndStore, processExtractOnly, preparePageAndStore }))
vi.mock("@/lib/run-dedupe", () => ({ runDedupe: vi.fn(async () => {}) }))
// The org's AI setting is read through the auth layer, which does not load here.
vi.mock("@/lib/org-features", () => ({
  withNoteSetFeature: (_noteSetId: string, _feature: string, fn: () => Promise<void>) => fn(),
}))

const { queuePagesForRerun } = await import("./rerun-pages.js")
const { claimNextFile, drainQueue } = await import("./ingest-queue.js")
const { requeueEditedPages } = await import("./image-edits.js")
const { abortNoteSetProcessing } = await import("./reprocess.js")

const storage = {
  read: async () => Buffer.from("img"),
  upload: async () => "blob://x",
} as unknown as BlobStorage

async function seedReadPage(noteSetId: string): Promise<string> {
  const db = connectTestDb()
  const id = await seedFile({ noteSetId, status: "done", cleanedBlobUrl: "blob://cleaned", withStages: true })
  await db.update(files).set({ rawBlobUrl: "blob://raw" }).where(eq(files.id, id))
  await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, id))
  return id
}

describe.skipIf(!hasTestDb)("re-runs by hand go through the worker queue (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    vi.clearAllMocks()
  })

  it("queues a raw re-run with every file stage waiting", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedReadPage(noteSetId)
    await db.update(files).set({ staleClaims: 2, errorMessage: "old" }).where(eq(files.id, page))

    expect(await queuePagesForRerun(noteSetId, [page], "raw")).toEqual([page])

    const [row] = await db.select().from(files).where(eq(files.id, page))
    expect(row.status).toBe("pending")
    expect(row.rerunMode).toBe("raw")
    expect(row.staleClaims).toBe(0)
    expect(row.errorMessage).toBeNull()
    const stages = await db.select().from(stageRuns).where(eq(stageRuns.fileId, page))
    expect(stages.every((s) => s.status === "pending")).toBe(true)
  })

  it("queues a vision re-run with only extract waiting", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedReadPage(noteSetId)

    await queuePagesForRerun(noteSetId, [page], "vision")

    const stages = await db.select().from(stageRuns).where(eq(stageRuns.fileId, page))
    const byStage = Object.fromEntries(stages.map((s) => [s.stage, s.status]))
    expect(byStage).toEqual({ orient: "done", clean: "done", extract: "pending" })
  })

  it("skips a page without the image the mode reads, and pages of another set", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const other = await seedNoteSet({ pipelineStatus: "done" })
    const noRaw = await seedFile({ noteSetId, status: "done", cleanedBlobUrl: "blob://cleaned" })
    const elsewhere = await seedReadPage(other)

    expect(await queuePagesForRerun(noteSetId, [noRaw, elsewhere], "raw")).toEqual([])
  })

  it("leaves a page that is queued or in work to that read", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "file_processing" })
    const inWork = await seedReadPage(noteSetId)
    const failed = await seedReadPage(noteSetId)
    await db.update(files).set({ status: "processing", claimedAt: new Date() }).where(eq(files.id, inWork))
    await db.update(files).set({ status: "failed" }).where(eq(files.id, failed))

    expect(await queuePagesForRerun(noteSetId, [inWork, failed], "raw")).toEqual([failed])

    const [row] = await db.select().from(files).where(eq(files.id, inWork))
    expect(row.status).toBe("processing")
    expect(row.rerunMode).toBeNull()
  })

  it("recovers whole scanner pages in place, retaining raw fallback and slice boundaries", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "file_processing" })
    const ids = []
    for (const n of [1, 2, 3, 4]) {
      const id = await seedReadPage(noteSetId)
      ids.push(id)
      await connectTestDb().update(files).set({
        originalName: `paper.pdf (side ${n})` + (n === 2 ? " (del 1)" : ""),
        sourceId: "src", sourcePageNumber: n, imageEditedAt: n === 3 ? new Date() : null,
      }).where(eq(files.id, id))
    }
    recoverScannerPage.mockImplementation(async (_, n) => {
      if (n === 4) throw new Error("unavailable")
      return { scannerMasks: true, image: Buffer.from("complete"), foregroundHeader: Buffer.from("header") }
    })
    await queuePagesForRerun(noteSetId, ids, "raw")
    await drainQueue(noteSetId, storage, { batchSize: 1 })
    expect(recoverScannerPage).toHaveBeenCalledTimes(2)
    expect(processAndStore).toHaveBeenCalledWith(ids[0], noteSetId, Buffer.from("complete"), storage, Buffer.from("header"))
    for (const id of ids.slice(1)) {
      expect(processAndStore).toHaveBeenCalledWith(id, noteSetId, Buffer.from("img"), storage)
    }
    expect(preparePageAndStore).not.toHaveBeenCalled()
  })

  it("hands the claimed page its mode, and the worker reads it that way", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "file_processing" })
    const raw = await seedReadPage(noteSetId)
    const vision = await seedReadPage(noteSetId)
    const plain = await seedReadPage(noteSetId)
    await queuePagesForRerun(noteSetId, [raw], "raw")
    await queuePagesForRerun(noteSetId, [vision], "vision")
    // An edited image goes back on the plain path.
    await connectTestDb().update(files).set({ status: "pending" }).where(eq(files.id, plain))

    await drainQueue(noteSetId, storage, { batchSize: 1 })

    expect(processAndStore).toHaveBeenCalledTimes(1)
    expect(processAndStore.mock.calls[0]).toContain(raw)
    const extractCalls = processExtractOnly.mock.calls as unknown as unknown[][]
    const byId = Object.fromEntries(extractCalls.map((c) => [c[0], c[6]]))
    expect(byId[vision]).toEqual({ forceVision: true })
    expect(byId[plain]).toEqual({ forceVision: false })
    expect(preparePageAndStore).not.toHaveBeenCalled()
  })

  it("the claim returns the mode", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "file_processing" })
    const page = await seedReadPage(noteSetId)
    await queuePagesForRerun(noteSetId, [page], "vision")
    expect((await claimNextFile(noteSetId))?.rerunMode).toBe("vision")
  })

  it("an edited page is read as edited, never from the raw scan", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedReadPage(noteSetId)
    await db.update(files).set({ rerunMode: "raw", imageEditedAt: new Date() }).where(eq(files.id, page))

    expect(await requeueEditedPages(noteSetId)).toBe(1)

    const [row] = await db.select().from(files).where(eq(files.id, page))
    expect(row.rerunMode).toBeNull()
  })

  it("an abort that restores a page's earlier reading drops its re-run", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "file_processing" })
    const page = await seedReadPage(noteSetId)
    await db.update(stageRuns).set({ result: { ocrText: "Trumpet 1" } }).where(eq(stageRuns.fileId, page))
    await queuePagesForRerun(noteSetId, [page], "raw")

    await abortNoteSetProcessing(noteSetId, "test-org")

    const [row] = await db.select().from(files).where(eq(files.id, page))
    expect(row.status).toBe("done")
    expect(row.rerunMode).toBeNull()
  })
})
