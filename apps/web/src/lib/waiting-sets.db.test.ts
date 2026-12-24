import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { files, noteSets, stageRuns } from "../db/schema.js"

// The kick reaches no worker: what a move leaves behind is the test.
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck: vi.fn(), kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: async () => {} }))

const { claimWaitingSets, createWaitingSetTaker, findWaitingSets, WAITING_SET_MS } = await import("./waiting-sets.js")
const { movePages } = await import("./note-set-split.js")

const secondsAgo = (s: number) => new Date(Date.now() - s * 1_000)
const later = (ms: number) => new Date(Date.now() + ms)

describe.skipIf(!hasTestDb)("sets that wait for their analysis (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  /** A set with one read page that has been still for `still` seconds. */
  async function seedWaiting(still = 60, over: Partial<typeof noteSets.$inferInsert> = {}): Promise<string> {
    const db = connectTestDb()
    const id = await seedNoteSet({ updatedAt: secondsAgo(still), ...over })
    const file = await seedFile({ noteSetId: id, status: "done", withStages: true })
    await db.update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, file))
    await db.update(files).set({ updatedAt: secondsAgo(still) }).where(eq(files.id, file))
    return id
  }

  /** The same set after an analysis that finished `ago` seconds back. */
  async function seedAnalyzed(ago = 600): Promise<string> {
    const db = connectTestDb()
    const id = await seedWaiting(ago + 60, { pipelineStatus: "done" })
    await seedFile({ noteSetId: id, status: "done", withStages: true, sortOrder: 1 })
    await db.update(stageRuns).set({ status: "done", updatedAt: secondsAgo(ago + 60) }).where(eq(stageRuns.noteSetId, id))
    await db.update(files).set({ updatedAt: secondsAgo(ago + 60) }).where(eq(files.noteSetId, id))
    for (const stage of ["dedupe", "analyze", "store"]) {
      await db.insert(stageRuns).values({
        id: `${stage}-${id}`,
        noteSetId: id,
        stage,
        status: "done",
        createdAt: secondsAgo(ago),
        updatedAt: secondsAgo(ago),
      })
    }
    return id
  }

  it("finds both sets of a page move seconds after it, though no poke arrived", async () => {
    const db = connectTestDb()
    const source = await seedAnalyzed()
    const target = await seedAnalyzed()
    const [page] = await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, source))
    expect(await claimWaitingSets()).toEqual([])

    await movePages("test-org", source, [page.id], { kind: "existing", noteSetId: target })

    // Not at once: a poke that did arrive starts the analysis within 3 s.
    expect(await claimWaitingSets()).toEqual([])
    const taken = await claimWaitingSets({ now: later(WAITING_SET_MS + 1_000) })
    expect(taken.map((s) => s.noteSetId).sort()).toEqual([source, target].sort())
  })

  it("counts the wait from the last of several moves", async () => {
    const db = connectTestDb()
    const source = await seedAnalyzed()
    const [page] = await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, source))
    await movePages("test-org", source, [page.id], { kind: "existing", noteSetId: await seedAnalyzed() })
    // The next move came 4 s later. It changed no page that stayed behind.
    await db.update(noteSets).set({ abortRequested: later(4_000), updatedAt: secondsAgo(60) }).where(eq(noteSets.id, source))

    const at = (ms: number) => findWaitingSets({ idleMs: WAITING_SET_MS, now: later(ms), only: [source] })
    expect(await at(6_000)).toEqual([])
    expect(await at(10_000)).toHaveLength(1)
  })

  it("does not take a set because a person changed a page", async () => {
    const id = await seedAnalyzed()
    await connectTestDb().update(noteSets).set({ pipelineStatus: "file_processing" }).where(eq(noteSets.id, id))
    await connectTestDb().update(files).set({ updatedAt: secondsAgo(60) }).where(eq(files.noteSetId, id))
    expect(await findWaitingSets({ idleMs: 0 })).toEqual([])
  })

  it("gives a set to one worker only, however many look at once", async () => {
    const id = await seedWaiting()
    const now = new Date()
    const all = await Promise.all(Array.from({ length: 8 }, () => claimWaitingSets({ now })))
    expect(all.flat()).toEqual([{ noteSetId: id, orgId: "test-org" }])
  })

  it("frees a claim whose worker died", async () => {
    const id = await seedWaiting()
    expect(await claimWaitingSets()).toHaveLength(1)
    expect(await claimWaitingSets()).toHaveLength(0)
    expect(await claimWaitingSets({ now: later(WAITING_SET_MS + 1_000) })).toEqual([
      { noteSetId: id, orgId: "test-org" },
    ])
  })

  it("leaves sets alone that somebody else is on", async () => {
    await seedWaiting(60, { externalIngestStatus: "running" })
    await seedWaiting(60, { uploadingUntil: later(20_000) })
    const reading = await seedWaiting()
    await seedFile({ noteSetId: reading, status: "pending" })
    const analyzing = await seedWaiting(60, { pipelineStatus: "deduping" })
    await connectTestDb().insert(stageRuns).values({ id: "run", noteSetId: analyzing, stage: "dedupe", status: "processing" })

    expect(await findWaitingSets({ idleMs: 0 })).toEqual([])
  })

  it("takes a set whose upload window has passed", async () => {
    const id = await seedWaiting(60, { uploadingUntil: secondsAgo(1) })
    expect((await claimWaitingSets()).map((s) => s.noteSetId)).toEqual([id])
  })

  it("tries a set the ready-check turns down once per two minutes, so the worker can stop", async () => {
    const id = await seedWaiting()
    let at = Date.now()
    const start = vi.fn()
    const take = createWaitingSetTaker({ start, now: () => at })

    expect(await take()).toBe(1)
    expect(start).toHaveBeenCalledWith(id, "test-org")
    for (at += 10_000; at < Date.now() + 110_000; at += 10_000) expect(await take()).toBe(0)
    at = Date.now() + 121_000
    expect(await take()).toBe(1)
  })
})
