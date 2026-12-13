import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet } from "../../test/db.js"
import { noteSets } from "../../db/schema.js"
import type { SyncCheck } from "../../app/_components/sync-check-model.js"

// The check reads a real portal; these tests cover what is stored around it.
const readPortal = vi.fn()
vi.mock("./browser-sink", () => ({
  portalSink: () => ({ readPortal, ingest: vi.fn() }),
}))
vi.mock("./ingest-files", () => ({ loadIngestFiles: vi.fn(async () => []) }))
vi.mock("@/lib/note-set-approval", () => ({ isApprovalCurrent: vi.fn(async () => true) }))
vi.mock("@/lib/metrics/external", async (original) => ({
  ...(await original<typeof import("@/lib/metrics/external")>()),
  recordExternalVoices: vi.fn(),
}))

const { runSyncCheck, startSyncCheck } = await import("./sync-check.js")
const { markChecksWaiting, takeNextCheck } = await import("./check-queue.js")
const { cancelSyncs, listSyncQueue, queueSyncs, stopSyncQueueTimers } = await import("./sync-queue.js")

const ORG = "org-a"
const NO_ARCHIVE = { state: "ok", voices: null, voicesIncomplete: null, archive: { entries: [], complete: true } }
const ENTRY = {
  externalId: "abcdefghij12",
  title: "Loch Lomond",
  arranger: null,
  archiveNumber: "112",
  fileCount: 14,
  noteSetId: null,
}

async function ready(patch: Partial<typeof noteSets.$inferInsert> = {}): Promise<string> {
  return seedNoteSet({ orgId: ORG, title: "Loch Lomond", pipelineStatus: "done", approvedAt: new Date(), ...patch })
}

async function row(id: string) {
  const [r] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, id))
  return r
}

/** Store a running check without starting its run, so the test runs it itself. */
async function checking(id: string): Promise<SyncCheck> {
  const check: SyncCheck = { state: "checking", id: `check-${id}`, startedAt: new Date().toISOString(), pages: "all" }
  await connectTestDb().update(noteSets).set({ externalSyncCheck: check }).where(eq(noteSets.id, id))
  return check
}

describe.skipIf(!hasTestDb)("stored sync check", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    readPortal.mockReset()
  })
  afterEach(() => {
    stopSyncQueueTimers()
  })

  it("stores the check at once and shows it in the queue", async () => {
    const a = await ready()
    // Answers only when the test says so: until then the check stays open.
    let answer: (value: unknown) => void = () => {}
    readPortal.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    expect(await startSyncCheck(ORG, a, "approved")).toBe(true)
    const stored = (await row(a)).externalSyncCheck as SyncCheck
    expect(stored.state).toBe("checking")
    expect(stored.pages).toBe("approved")
    expect((await listSyncQueue(ORG)).map((i) => [i.id, i.status])).toEqual([[a, "checking"]])

    // Let the background run end, so it gives this machine's browser back.
    answer({ state: "missing" })
    await vi.waitFor(async () => {
      expect(((await row(a)).externalSyncCheck as SyncCheck).state).toBe("failed")
    })
  })

  it("lets one machine take a stored check, once", async () => {
    const a = await ready()
    await checking(a)
    const first = await takeNextCheck()
    expect(first).toMatchObject({ kind: "set", orgId: ORG, noteSetId: a })
    expect(((await row(a)).externalSyncCheck as SyncCheck & { takenAt?: string }).takenAt).toBeTruthy()
    expect(await takeNextCheck()).toBeNull()
  })

  it("does not take a check that was lost long ago", async () => {
    const a = await ready()
    const startedAt = new Date(Date.now() - 60 * 60_000).toISOString()
    await connectTestDb()
      .update(noteSets)
      .set({ externalSyncCheck: { state: "checking", id: "old", startedAt, pages: "all" } })
      .where(eq(noteSets.id, a))
    expect(await takeNextCheck()).toBeNull()
  })

  it("keeps a check that waits behind a long job, and shows it as waiting", async () => {
    const a = await ready()
    const startedAt = new Date(Date.now() - 60 * 60_000).toISOString()
    await connectTestDb()
      .update(noteSets)
      .set({ externalSyncCheck: { state: "checking", id: "behind", startedAt, pages: "all" } })
      .where(eq(noteSets.id, a))
    await markChecksWaiting()
    // Lost before the mark: the mark does not bring it back.
    expect(((await row(a)).externalSyncCheck as { waitSeenAt?: string }).waitSeenAt).toBeUndefined()

    await checking(a)
    await markChecksWaiting(Date.now())
    // An hour later, still seen by the drain a minute ago: it waits on.
    const stored = (await row(a)).externalSyncCheck as { waitSeenAt?: string }
    expect(stored.waitSeenAt).toBeTruthy()
    expect((await listSyncQueue(ORG)).map((i) => [i.id, i.status, i.waiting])).toEqual([[a, "checking", true]])
    await connectTestDb()
      .update(noteSets)
      .set({ externalSyncCheck: { ...(stored as object), startedAt } })
      .where(eq(noteSets.id, a))
    expect(await takeNextCheck()).toMatchObject({ kind: "set", noteSetId: a })
    expect((await listSyncQueue(ORG)).map((i) => [i.id, i.waiting])).toEqual([[a, false]])
  })

  it("does not check a set that is already queued", async () => {
    const a = await ready()
    await queueSyncs(ORG, [
      { noteSetId: a, request: { createVoices: [], targetExternalId: null, sameAs: null, pages: "all" } },
    ])
    expect(await startSyncCheck(ORG, a, "all")).toBe(false)
  })

  it("queues the upload itself when there is nothing to choose", async () => {
    const a = await ready()
    readPortal.mockResolvedValue(NO_ARCHIVE)
    await runSyncCheck(ORG, a, await checking(a))
    const r = await row(a)
    expect(r.externalSyncCheck).toBeNull()
    expect(["queued", "running"]).toContain(r.externalIngestStatus)
  })

  it("waits for an answer when an entry in the portal looks like the set", async () => {
    const a = await ready()
    readPortal.mockResolvedValue({ ...NO_ARCHIVE, archive: { entries: [ENTRY], complete: true } })
    await runSyncCheck(ORG, a, await checking(a))
    const r = await row(a)
    expect(r.externalIngestStatus).toBe("idle")
    const stored = r.externalSyncCheck as SyncCheck
    expect(stored.state).toBe("confirm")
    expect(stored.state === "confirm" && stored.match?.candidates[0].externalId).toBe(ENTRY.externalId)

    // The header's queue carries what the director answers.
    const [item] = await listSyncQueue(ORG)
    expect(item.status).toBe("confirm")
    expect(item.confirm?.match?.suggested).toBe(ENTRY.externalId)

    // The answer queues the upload and closes the check.
    await queueSyncs(ORG, [
      { noteSetId: a, request: { createVoices: [], targetExternalId: ENTRY.externalId, sameAs: null, pages: "all" } },
    ])
    expect((await row(a)).externalSyncCheck).toBeNull()
    expect((await listSyncQueue(ORG))[0].status).toBe("queued")
  })

  it("ends as failed when the stored login no longer works, and leaves the set's status alone", async () => {
    const a = await ready({ externalIngestStatus: "done", externalIngestedAt: new Date(Date.now() - 86_400_000) })
    readPortal.mockResolvedValue({ state: "missing" })
    await runSyncCheck(ORG, a, await checking(a))
    const r = await row(a)
    expect(r.externalIngestStatus).toBe("done")
    const stored = r.externalSyncCheck as SyncCheck
    expect(stored.state === "failed" && stored.error.code).toBe("SESSION_EXPIRED")
    const [item] = await listSyncQueue(ORG)
    expect(item.status).toBe("failed")
    expect(item.error?.sessionExpired).toBe(true)
  })

  it("ends a re-sync with nothing new without opening the portal", async () => {
    const a = await ready({
      externalId: ENTRY.externalId,
      externalUrl: "https://portal/entry",
      externalIngestStatus: "done",
      externalIngestedAt: new Date(Date.now() - 86_400_000),
    })
    await runSyncCheck(ORG, a, await checking(a))
    expect(readPortal).not.toHaveBeenCalled()
    expect(((await row(a)).externalSyncCheck as SyncCheck).state).toBe("unchanged")
    const [item] = await listSyncQueue(ORG)
    expect(item.status).toBe("done")
    expect(item.unchanged).toBe(true)
  })

  it("stamps the sync time when nothing is new, so the set reads as published again", async () => {
    const before = new Date(Date.now() - 86_400_000)
    const a = await ready({
      externalId: ENTRY.externalId,
      externalUrl: "https://portal/entry",
      externalIngestStatus: "done",
      externalIngestedAt: before,
    })
    await runSyncCheck(ORG, a, await checking(a))
    const r = await row(a)
    expect(r.externalIngestStatus).toBe("done")
    expect(r.externalIngestedAt!.getTime()).toBeGreaterThan(before.getTime())
  })

  it("writes nothing once the check was cancelled", async () => {
    const a = await ready()
    const check = await checking(a)
    let answer: (value: unknown) => void = () => {}
    readPortal.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const run = runSyncCheck(ORG, a, check)
    await cancelSyncs(ORG, [a])
    answer(NO_ARCHIVE)
    await run
    const r = await row(a)
    expect(r.externalSyncCheck).toBeNull()
    expect(r.externalIngestStatus).toBe("idle")
  })

  it("lets a newer check win over an older run", async () => {
    const a = await ready()
    const old = await checking(a)
    const newer: SyncCheck = { ...old, id: "newer" }
    await connectTestDb().update(noteSets).set({ externalSyncCheck: newer }).where(eq(noteSets.id, a))
    readPortal.mockResolvedValue({ state: "missing" })
    await runSyncCheck(ORG, a, old)
    expect((await row(a)).externalSyncCheck).toEqual(newer)
  })
})
