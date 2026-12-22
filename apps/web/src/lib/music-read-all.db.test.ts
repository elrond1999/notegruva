import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { eq, inArray } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { files, musicMatches, omrJobs } from "@/db/schema"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "@/test/db"
import { readWaitingPages, seedMusicBatch } from "@/test/music-batch"

vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck: vi.fn(), kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => undefined) }))
vi.mock("@/lib/reprocess", () => ({ rerunNoteSetPipeline: vi.fn() }))
vi.mock("@/lib/auth", () => ({ getOrgFeatureFlags: vi.fn(async () => new Set(["music"])) }))
vi.mock("@/lib/omr-machine", () => ({ startOmrMachine: vi.fn(async () => "started" as const) }))

const { READ_ALL_BATCH, queueForReading, unreadPages } = await import("@/lib/music-read-all")
const { waitingInQueue } = await import("@/lib/omr-jobs")
const { finishMusicPassIfRead, sweepMusicPass } = await import("@/lib/music-pass")

const ORG = "org-a"
const cleaned = { cleanedBlobUrl: "/blob/x" }

describe.skipIf(!hasTestDb)("reading every page of an org", () => {
  let blobDir = ""
  beforeAll(async () => {
    connectTestDb()
    blobDir = await mkdtemp(join(tmpdir(), "notegruva-music-all-"))
    process.env.LOCAL_BLOB_DIR = blobDir
    process.env.BLOB_PATH_PREFIX = "test"
  })
  afterAll(async () => {
    await disconnectTestDb()
    await rm(blobDir, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await resetDb()
    process.env.OMR_SECRET = "s3cret"
  })

  it("lists shown pages, then copies, then pages a person ignored, and leaves the rest out", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ orgId: ORG })
    const page = (sortOrder: number) => seedFile({ noteSetId, status: "done", sortOrder, ...cleaned })
    const [ignored, blank, copy, shown, read] = [await page(1), await page(2), await page(3), await page(4), await page(5)]
    await seedFile({ noteSetId, status: "pending", ...cleaned })
    await seedFile({ noteSetId: await seedNoteSet({ orgId: "org-b" }), status: "done", ...cleaned })
    await db.update(files).set({ ignoredAt: new Date(), ignoredSource: "manual" }).where(eq(files.id, ignored))
    await db.update(files).set({ ignoredAt: new Date(), ignoredSource: "auto" }).where(eq(files.id, blank))
    await db.update(files).set({ duplicateOfId: shown }).where(eq(files.id, copy))
    await queueForReading([read])
    expect(await unreadPages(ORG)).toEqual({ ids: [shown, copy, ignored], shown: 1, copies: 1, ignored: 1 })
    expect(await waitingInQueue()).toBe(1)
  })

  it("makes no verdict when the pages are read, not even for a page whose music clearly matches a set", async () => {
    const db = connectTestDb()
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-a"],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b"] },
        { title: "Amazing Grace", tunes: ["tune-c"] },
        { title: "Scarborough Fair", tunes: ["tune-d"] },
      ],
    })
    const all = [...batch.unsorted, ...batch.sets.flatMap((s) => s.fileIds)]
    expect(await queueForReading(all)).toBe(4)
    expect(await queueForReading(all)).toBe(0)
    await readWaitingPages(batch)
    // Both ways the app ends a batch's reading: the last answer, and the sweep.
    await finishMusicPassIfRead(READ_ALL_BATCH)
    await sweepMusicPass()
    expect(await db.select().from(musicMatches)).toEqual([])
    const [page] = await db.select().from(files).where(inArray(files.id, batch.unsorted))
    expect(page.noteSetId).toBe(batch.stagingId)
    const jobs = await db.select().from(omrJobs)
    expect(jobs.every((j) => j.scoredAt !== null && j.status === "done")).toBe(true)
  })
})
