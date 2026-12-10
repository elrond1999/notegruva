import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { omrJobs } from "@/db/schema"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "@/test/db"

const {
  OMR_CLAIM_STALE_MS,
  OMR_MAX_ATTEMPTS,
  OMR_WAIT_MAX_MS,
  anyWaiting,
  claimOmrJob,
  completeOmrJob,
  countWaiting,
  expireOmrJobs,
  isClaimed,
  markScored,
  queueOmrJobs,
  readPages,
  unscoredBatches,
} = await import("@/lib/omr-jobs")

const job = async (fileId: string) => (await connectTestDb().select().from(omrJobs).where(eq(omrJobs.fileId, fileId)))[0]

describe.skipIf(!hasTestDb)("omr jobs", () => {
  let pages: string[] = []
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(disconnectTestDb)
  beforeEach(async () => {
    await resetDb()
    const noteSetId = await seedNoteSet()
    pages = []
    for (let i = 0; i < 3; i++) pages.push(await seedFile({ noteSetId, status: "done" }))
  })

  it("queues a page once", async () => {
    expect(await queueOmrJobs("b1", pages.slice(0, 2))).toHaveLength(2)
    expect(await queueOmrJobs("b2", pages)).toEqual([pages[2]])
    expect((await job(pages[0])).batchId).toBe("b1")
    expect(await countWaiting("b1")).toBe(2)
    expect(await anyWaiting()).toBe(true)
  })

  it("hands each waiting page out once, then nothing", async () => {
    await queueOmrJobs("b1", pages)
    const claimed = [await claimOmrJob(), await claimOmrJob(), await claimOmrJob()].map((c) => c.fileId)
    expect([...claimed].sort()).toEqual([...pages].sort())
    expect(await claimOmrJob()).toEqual({ fileId: null, gaveUp: [] })
    expect(await isClaimed(pages[0])).toBe(true)
    expect(await countWaiting("b1")).toBe(3)
  })

  it("closes a claimed page as read or failed, and only once", async () => {
    await queueOmrJobs("b1", pages.slice(0, 2))
    const first = (await claimOmrJob()).fileId as string
    const second = (await claimOmrJob()).fileId as string
    expect(await completeOmrJob(first, null)).toBe("b1")
    expect(await completeOmrJob(first, null)).toBeNull()
    expect(await completeOmrJob(second, "ValueError")).toBe("b1")
    expect(await completeOmrJob(pages[2], null)).toBeNull() // never queued
    expect((await job(second)).error).toBe("ValueError")
    expect(await readPages(pages)).toEqual(new Set([first]))
    expect(await countWaiting("b1")).toBe(0)
    expect(await anyWaiting()).toBe(false)
  })

  it("hands a page out again when its claim went stale, and gives it up after three tries", async () => {
    await queueOmrJobs("b1", [pages[0]])
    const t0 = new Date("2026-12-01T10:00:00Z")
    const later = (n: number) => new Date(t0.getTime() + n * (OMR_CLAIM_STALE_MS + 1000))
    expect((await claimOmrJob(t0)).fileId).toBe(pages[0])
    // Not stale yet: nothing to hand out.
    expect((await claimOmrJob(new Date(t0.getTime() + 60_000))).fileId).toBeNull()
    for (let attempt = 2; attempt <= OMR_MAX_ATTEMPTS; attempt++) {
      expect((await claimOmrJob(later(attempt - 1))).fileId).toBe(pages[0])
    }
    expect(await claimOmrJob(later(OMR_MAX_ATTEMPTS))).toEqual({ fileId: null, gaveUp: ["b1"] })
    expect(await job(pages[0])).toMatchObject({ status: "failed", error: "gave up" })
    expect(await countWaiting("b1")).toBe(0)
  })

  it("gives up pages that have waited for hours, so nothing waits for ever", async () => {
    await queueOmrJobs("b1", pages.slice(0, 2))
    await queueOmrJobs("b2", [pages[2]])
    await claimOmrJob()
    expect(await expireOmrJobs()).toEqual([])
    const late = new Date(Date.now() + OMR_WAIT_MAX_MS + 60_000)
    expect((await expireOmrJobs(late)).sort()).toEqual(["b1", "b2"])
    expect(await anyWaiting()).toBe(false)
    expect(await job(pages[0])).toMatchObject({ status: "failed", error: "expired" })
    expect(await expireOmrJobs(late)).toEqual([])
  })

  it("lists a batch as unjudged once every page is answered, until it is marked", async () => {
    await queueOmrJobs("b1", pages.slice(0, 2))
    const first = (await claimOmrJob()).fileId as string
    await completeOmrJob(first, null)
    const soon = new Date(Date.now() + 10 * 60_000)
    expect(await unscoredBatches(60_000, soon)).toEqual([]) // a page still waits
    const second = (await claimOmrJob()).fileId as string
    await completeOmrJob(second, "Timeout")
    expect(await unscoredBatches(60_000)).toEqual([]) // answered just now
    expect(await unscoredBatches(60_000, soon)).toEqual(["b1"])
    await markScored("b1")
    expect(await unscoredBatches(60_000, soon)).toEqual([])
  })
})
