import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedFile, seedNoteSet } from "../../test/db.js"
import { files, noteSets } from "../../db/schema.js"

// The run itself drives a real portal; these tests cover the queue around it.
const ingest = vi.fn()
vi.mock("./browser-sink", () => ({
  portalSink: () => ({ ingest }),
}))
vi.mock("./ingest-files", () => ({ loadIngestFiles: vi.fn(async () => []) }))
vi.mock("@/lib/note-set-approval", () => ({ isApprovalCurrent: vi.fn(async () => true) }))

const {
  STALE_SECONDS,
  cancelSyncs,
  claimNextSync,
  kickSyncQueue,
  listSyncQueue,
  queueSyncs,
  runClaimedSync,
  stopSyncQueueTimers,
} = await import("./sync-queue.js")
const { IngestAbortedError, SessionExpiredError, UploadFailedError } = await import("./errors.js")

const REQUEST = { createVoices: [], targetExternalId: null, sameAs: null, pages: "all" as const }

async function ready(orgId: string, title = "Loch Lomond"): Promise<string> {
  return seedNoteSet({ orgId, title, pipelineStatus: "done", approvedAt: new Date() })
}

async function row(id: string) {
  const db = connectTestDb()
  const [r] = await db.select().from(noteSets).where(eq(noteSets.id, id))
  return r
}

describe.skipIf(!hasTestDb)("sync queue", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    ingest.mockReset()
  })

  it("claims an org's sets one at a time, in the order they were queued", async () => {
    const a = await ready("org-a")
    const b = await ready("org-a")
    await queueSyncs("org-a", [
      { noteSetId: b, request: REQUEST },
      { noteSetId: a, request: REQUEST },
    ])

    const first = await claimNextSync("run-1")
    expect(first?.noteSetId).toBe(b)
    // The org has a live run: the next set waits.
    expect(await claimNextSync("run-2")).toBeNull()

    await connectTestDb().update(noteSets).set({ externalIngestStatus: "done" }).where(eq(noteSets.id, b))
    expect((await claimNextSync("run-3"))?.noteSetId).toBe(a)
  })

  it("runs another org's set while one org's set runs", async () => {
    const a = await ready("org-a")
    const b = await ready("org-b")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    await queueSyncs("org-b", [{ noteSetId: b, request: REQUEST }])
    expect((await claimNextSync("run-1"))?.noteSetId).toBe(a)
    expect((await claimNextSync("run-2"))?.noteSetId).toBe(b)
  })

  it("takes up a run whose heartbeat went stale", async () => {
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    await claimNextSync("run-1")
    expect(await claimNextSync("run-2")).toBeNull()

    const old = new Date(Date.now() - (STALE_SECONDS + 5) * 1000)
    await connectTestDb()
      .update(noteSets)
      .set({ externalIngestHeartbeatAt: old })
      .where(eq(noteSets.id, a))
    expect((await claimNextSync("run-2"))?.noteSetId).toBe(a)
    expect((await row(a)).externalIngestRunId).toBe("run-2")
  })

  it("does not queue a set that is already queued or running", async () => {
    const a = await ready("org-a")
    expect(await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])).toEqual([a])
    expect(await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])).toEqual([])
  })

  it("does not queue another org's set", async () => {
    const a = await ready("org-a")
    expect(await queueSyncs("org-b", [{ noteSetId: a, request: REQUEST }])).toEqual([])
  })

  it("stores the result of a finished run", async () => {
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    ingest.mockResolvedValue({
      externalId: "abcdefghij12",
      externalUrl: "https://portal/entry",
      ingestedAt: new Date(),
      warnings: [],
    })
    const claimed = await claimNextSync("run-1")
    await runClaimedSync(claimed!, "run-1")
    const r = await row(a)
    expect(r.externalIngestStatus).toBe("done")
    expect(r.externalUrl).toBe("https://portal/entry")
    expect(r.externalIngestRunId).toBeNull()
  })

  it("follows the entry of the set it was queued behind", async () => {
    const leader = await ready("org-a")
    const follower = await ready("org-a")
    await connectTestDb()
      .update(noteSets)
      .set({ externalId: "leaderentry1" })
      .where(eq(noteSets.id, leader))
    await queueSyncs("org-a", [{ noteSetId: follower, request: { ...REQUEST, sameAs: leader } }])
    ingest.mockResolvedValue({ externalId: "leaderentry1", externalUrl: "u", ingestedAt: new Date(), warnings: [] })
    await runClaimedSync((await claimNextSync("run-1"))!, "run-1")
    expect(ingest.mock.calls[0][0].externalId).toBe("leaderentry1")
  })

  it("an expired login fails the org's waiting sets too", async () => {
    const a = await ready("org-a")
    const b = await ready("org-a")
    await queueSyncs("org-a", [
      { noteSetId: a, request: REQUEST },
      { noteSetId: b, request: REQUEST },
    ])
    ingest.mockRejectedValue(new SessionExpiredError())
    await runClaimedSync((await claimNextSync("run-1"))!, "run-1")
    expect((await row(a)).externalIngestStatus).toBe("failed")
    const waiting = await row(b)
    expect(waiting.externalIngestStatus).toBe("failed")
    expect((waiting.externalIngestError as { code: string }).code).toBe("SESSION_EXPIRED")
  })

  it("cancel leaves the set idle, and the run does not write over it", async () => {
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    const claimed = await claimNextSync("run-1")
    ingest.mockImplementation(async () => {
      await cancelSyncs("org-a", [a])
      throw new IngestAbortedError()
    })
    await runClaimedSync(claimed!, "run-1")
    const r = await row(a)
    expect(r.externalIngestStatus).toBe("idle")
    expect(r.externalIngestRunId).toBeNull()
  })

  describe("a run that hangs", () => {
    beforeEach(() => {
      process.env.SYNC_STALL_MS = "200"
    })
    afterEach(() => {
      delete process.env.SYNC_STALL_MS
    })

    it("fails as STALLED and aborts the sink when no step is reported", async () => {
      const a = await ready("org-a")
      await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
      let signal: AbortSignal | undefined
      ingest.mockImplementation((_payload: unknown, opts: { signal: AbortSignal; onProgress: (e: unknown) => void }) => {
        signal = opts.signal
        opts.onProgress({ type: "step", step: "rehydrate" })
        // A call with no time limit: it never returns.
        return new Promise(() => {})
      })
      await runClaimedSync((await claimNextSync("run-1"))!, "run-1")
      const r = await row(a)
      expect(r.externalIngestStatus).toBe("failed")
      expect(r.externalIngestRunId).toBeNull()
      const error = r.externalIngestError as { code: string; message: string }
      expect(error.code).toBe("STALLED")
      expect(error.message).toContain("rehydrate")
      expect(signal?.aborted).toBe(true)
      // The org's queue is free again.
      const b = await ready("org-a")
      await queueSyncs("org-a", [{ noteSetId: b, request: REQUEST }])
      expect((await claimNextSync("run-2"))?.noteSetId).toBe(b)
    })

    it("gives a failed run longer to store its debug bundle", async () => {
      const a = await ready("org-a")
      await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
      ingest.mockImplementation(async (_payload: unknown, opts: { onDebugCapture: () => void }) => {
        opts.onDebugCapture()
        // 400 ms: over the 200 ms limit, under the 600 ms a capture gets.
        await new Promise((resolve) => setTimeout(resolve, 400))
        throw new UploadFailedError("Filen ble ikke lagret i Styreportalen")
      })
      await runClaimedSync((await claimNextSync("run-1"))!, "run-1")
      const r = await row(a)
      expect(r.externalIngestStatus).toBe("failed")
      expect((r.externalIngestError as { code: string }).code).toBe("UPLOAD_FAILED")
    })

    it("lets a slow run go on while it keeps reporting steps", async () => {
      const a = await ready("org-a")
      await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
      ingest.mockImplementation(async (_payload: unknown, opts: { onProgress: (e: unknown) => void }) => {
        // 500 ms in all, over the 200 ms limit, but never 200 ms silent.
        for (let i = 1; i <= 5; i++) {
          await new Promise((resolve) => setTimeout(resolve, 100))
          opts.onProgress({ type: "step", step: "upload", fileIndex: i, total: 5, voice: "Flute" })
        }
        return { externalId: "abcdefghij12", externalUrl: "u", ingestedAt: new Date(), warnings: [] }
      })
      await runClaimedSync((await claimNextSync("run-1"))!, "run-1")
      expect((await row(a)).externalIngestStatus).toBe("done")
    })
  })

  it("a set that lost its approval fails instead of uploading", async () => {
    const { isApprovalCurrent } = await import("@/lib/note-set-approval")
    vi.mocked(isApprovalCurrent).mockResolvedValueOnce(false)
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    await runClaimedSync((await claimNextSync("run-1"))!, "run-1")
    expect(ingest).not.toHaveBeenCalled()
    expect(((await row(a)).externalIngestError as { code: string }).code).toBe("NOT_APPROVED")
  })

  it("a set with image edits not analysed yet fails instead of uploading", async () => {
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    const page = await seedFile({ noteSetId: a })
    await connectTestDb().update(files).set({ imageEditedAt: new Date() }).where(eq(files.id, page))
    await runClaimedSync((await claimNextSync("run-1"))!, "run-1")
    expect(ingest).not.toHaveBeenCalled()
    expect(((await row(a)).externalIngestError as { code: string }).code).toBe("NOT_READY")
  })
})

describe.skipIf(!hasTestDb)("sync queue kick", () => {
  const ENV_KEYS = ["FLY_PROCESS_GROUP", "SYNC_URL", "INGEST_CLAIM_TOKEN", "SYNC_IDLE_EXIT_MS"]
  const savedEnv: Record<string, string | undefined> = {}
  const fetchMock = vi.fn(async () => new Response(null, { status: 202 }))
  const killMock = vi.fn((_pid: number, _signal?: string | number): true => true)

  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    ingest.mockReset()
    fetchMock.mockClear()
    killMock.mockClear()
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    // The queue keeps its state on globalThis; each test starts fresh.
    delete (globalThis as Record<symbol, unknown>)[Symbol.for("@notegruva/web#syncQueue")]
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(process, "kill").mockImplementation(killMock)
    return () => {
      // First, while `process.kill` is still the mock: a timer left behind
      // would send a real SIGTERM to the test worker.
      stopSyncQueueTimers()
      for (const key of ENV_KEYS) {
        if (savedEnv[key] === undefined) delete process.env[key]
        else process.env[key] = savedEnv[key]
      }
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

  it("on web, wakes the sync machine when a set waits, and does not run it there", async () => {
    process.env.FLY_PROCESS_GROUP = "web"
    process.env.SYNC_URL = "http://notegruva.flycast:8081/"
    process.env.INGEST_CLAIM_TOKEN = "secret"
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])

    kickSyncQueue({ force: true })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock).toHaveBeenCalledWith("http://notegruva.flycast:8081/api/external/sync/kick", {
      method: "POST",
      headers: { "x-ingest-claim-token": "secret" },
    })
    expect(ingest).not.toHaveBeenCalled()
    expect((await row(a)).externalIngestStatus).toBe("queued")
  })

  it("on web, wakes the sync machine for a stored check, and does not run it there", async () => {
    process.env.FLY_PROCESS_GROUP = "web"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    const a = await ready("org-a")
    const check = { state: "checking", id: "check-a", startedAt: new Date().toISOString(), pages: "all" }
    await connectTestDb().update(noteSets).set({ externalSyncCheck: check }).where(eq(noteSets.id, a))

    kickSyncQueue({ force: true })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await settle()
    // Not taken on web: the sync machine takes it.
    expect((await row(a)).externalSyncCheck).toEqual(check)
  })

  it("on web, does not wake the sync machine for a check that was lost long ago", async () => {
    process.env.FLY_PROCESS_GROUP = "web"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    const a = await ready("org-a")
    const startedAt = new Date(Date.now() - 60 * 60_000).toISOString()
    const check = { state: "checking", id: "check-a", startedAt, pages: "all" }
    await connectTestDb().update(noteSets).set({ externalSyncCheck: check }).where(eq(noteSets.id, a))
    kickSyncQueue({ force: true })
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("on web, does not wake the sync machine when nothing waits", async () => {
    process.env.FLY_PROCESS_GROUP = "web"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    kickSyncQueue({ force: true })
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("on a worker, ignores the kick", async () => {
    process.env.FLY_PROCESS_GROUP = "worker"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    kickSyncQueue({ force: true })
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await row(a)).externalIngestStatus).toBe("queued")
  })

  it("on the sync machine, runs the queue and then stops itself", async () => {
    process.env.FLY_PROCESS_GROUP = "sync"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    process.env.SYNC_IDLE_EXIT_MS = "200"
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    ingest.mockResolvedValue({ externalId: "abcdefghij12", externalUrl: "u", ingestedAt: new Date(), warnings: [] })

    kickSyncQueue({ force: true })
    await vi.waitFor(async () => expect((await row(a)).externalIngestStatus).toBe("done"))
    expect(fetchMock).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(killMock).toHaveBeenCalledWith(process.pid, "SIGTERM"), { timeout: 3000 })
  })

  it("on the sync machine, runs one job at a time: a check waits for the upload, then goes before the next one", async () => {
    process.env.FLY_PROCESS_GROUP = "sync"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    const a = await ready("org-a", "First")
    const b = await ready("org-a", "Checked")
    const c = await ready("org-a", "Second")
    await queueSyncs("org-a", [
      { noteSetId: a, request: REQUEST },
      { noteSetId: c, request: REQUEST },
    ])
    const checkOf = async (id: string) => (await row(id)).externalSyncCheck as { state?: string; takenAt?: string } | null
    let finishFirst: () => void = () => {}
    const checkWhenSecondStarted: Array<{ state?: string; takenAt?: string } | null> = []
    const result = { externalId: "abcdefghij12", externalUrl: "u", ingestedAt: new Date(), warnings: [] }
    ingest
      .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = () => resolve(result))))
      .mockImplementationOnce(async () => {
        checkWhenSecondStarted.push(await checkOf(b))
        return result
      })

    kickSyncQueue({ force: true })
    await vi.waitFor(() => expect(ingest).toHaveBeenCalledTimes(1))
    // A check comes in while the first upload runs: it waits, it does not run beside it.
    const check = { state: "checking", id: "check-b", startedAt: new Date().toISOString(), pages: "all" }
    await connectTestDb().update(noteSets).set({ externalSyncCheck: check }).where(eq(noteSets.id, b))
    kickSyncQueue({ force: true })
    await settle()
    expect((await checkOf(b))?.takenAt).toBeUndefined()
    expect((await listSyncQueue("org-a")).find((i) => i.id === b)).toMatchObject({ status: "checking", waiting: true })

    finishFirst()
    await vi.waitFor(async () => expect((await row(c)).externalIngestStatus).toBe("done"))
    // The check ran before the second upload started.
    expect(checkWhenSecondStarted).toHaveLength(1)
    expect(checkWhenSecondStarted[0]?.state === "checking" && !checkWhenSecondStarted[0]?.takenAt).toBe(false)
  })

  it("on the sync machine, stops when it cannot read the queue", async () => {
    process.env.FLY_PROCESS_GROUP = "sync"
    process.env.SYNC_IDLE_EXIT_MS = "200"
    const read = vi.spyOn(connectTestDb(), "execute").mockRejectedValue(new Error("database is down"))
    kickSyncQueue({ force: true })
    await vi.waitFor(() => expect(killMock).toHaveBeenCalledWith(process.pid, "SIGTERM"), { timeout: 3000 })
    expect(read).toHaveBeenCalled()
  })

  it("on the sync machine, does not stop while a set still waits", async () => {
    process.env.FLY_PROCESS_GROUP = "sync"
    process.env.SYNC_IDLE_EXIT_MS = "200"
    const a = await ready("org-a")
    await queueSyncs("org-a", [{ noteSetId: a, request: REQUEST }])
    // Another machine's run of the same org is live, so this set can't be claimed yet.
    const b = await ready("org-a")
    await connectTestDb()
      .update(noteSets)
      .set({ externalIngestStatus: "running", externalIngestRunId: "other", externalIngestHeartbeatAt: new Date() })
      .where(eq(noteSets.id, b))

    kickSyncQueue({ force: true })
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(killMock).not.toHaveBeenCalled()
    expect((await row(a)).externalIngestStatus).toBe("queued")
  })
})

describe.skipIf(!hasTestDb)("sync queue listing", () => {
  const NOW = Date.now()
  const minutesAgo = (m: number) => new Date(NOW - m * 60_000)
  let group: string | undefined

  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    // A worker never runs the queue, so listing does not start a sync under the test.
    group = process.env.FLY_PROCESS_GROUP
    process.env.FLY_PROCESS_GROUP = "worker"
  })
  afterEach(() => {
    if (group === undefined) delete process.env.FLY_PROCESS_GROUP
    else process.env.FLY_PROCESS_GROUP = group
  })

  async function set(orgId: string, title: string, patch: Partial<typeof noteSets.$inferInsert>): Promise<string> {
    const id = await ready(orgId, title)
    await connectTestDb().update(noteSets).set(patch).where(eq(noteSets.id, id))
    return id
  }

  it("lists active sets in queue order and recent endings, for the org only", async () => {
    const running = await set("org-a", "Running", {
      externalIngestStatus: "running",
      externalIngestQueuedAt: minutesAgo(3),
      externalIngestHeartbeatAt: minutesAgo(0),
      externalIngestProgress: { plan: { createVoices: 0, newEntry: false }, trail: { current: null, seen: [], fileTotal: null } },
    })
    const queued = await set("org-a", "Queued", { externalIngestStatus: "queued", externalIngestQueuedAt: minutesAgo(2) })
    const done = await set("org-a", "Done", {
      externalIngestStatus: "done",
      externalIngestQueuedAt: minutesAgo(5),
      externalIngestedAt: minutesAgo(4),
      externalUrl: "https://portal/entry",
      externalIngestWarnings: [
        { kind: "missing-voice", voice: "Horn 3", message: "Finnes ikke" },
        { kind: "kept-existing", voice: "Tuba", message: "" },
      ],
    })
    await set("org-a", "Old done", { externalIngestStatus: "done", externalIngestQueuedAt: minutesAgo(40), externalIngestedAt: minutesAgo(30) })
    await set("org-a", "Idle", { externalIngestStatus: "idle" })
    await set("org-b", "Other org", { externalIngestStatus: "queued", externalIngestQueuedAt: minutesAgo(1) })

    const items = await listSyncQueue("org-a", NOW)
    expect(items.map((i) => i.id)).toEqual([done, running, queued])
    const byId = new Map(items.map((i) => [i.id, i]))
    expect(byId.get(running)?.progress).not.toBeNull()
    expect(byId.get(queued)).toMatchObject({ status: "queued", finishedAt: null })
    expect(byId.get(done)).toMatchObject({
      status: "done",
      leftOut: 1,
      externalUrl: "https://portal/entry",
      finishedAt: minutesAgo(4).toISOString(),
    })
  })

  it("keeps a failure for a day, timed by its last heartbeat or else its queue time", async () => {
    const ran = await set("org-a", "Ran", {
      externalIngestStatus: "failed",
      externalIngestQueuedAt: minutesAgo(120),
      externalIngestHeartbeatAt: minutesAgo(100),
      externalIngestError: { code: "UPLOAD_FAILED", message: "Filen ble ikke lagret", bundleId: "debug" },
    })
    const expired = await set("org-a", "Expired", {
      externalIngestStatus: "failed",
      externalIngestQueuedAt: minutesAgo(60),
      externalIngestError: { code: "SESSION_EXPIRED", message: "Innloggingen gikk ut" },
    })
    await set("org-a", "Yesterday", {
      externalIngestStatus: "failed",
      externalIngestQueuedAt: minutesAgo(26 * 60),
      externalIngestHeartbeatAt: minutesAgo(25 * 60),
      externalIngestError: { code: "UPLOAD_FAILED", message: "x" },
    })

    const items = await listSyncQueue("org-a", NOW)
    expect(items.map((i) => i.id)).toEqual([ran, expired])
    expect(items[0]).toMatchObject({
      finishedAt: minutesAgo(100).toISOString(),
      error: { code: "UPLOAD_FAILED", message: "Filen ble ikke lagret", sessionExpired: false },
    })
    expect(items[0].error).not.toHaveProperty("bundleId")
    expect(items[1]).toMatchObject({ finishedAt: minutesAgo(60).toISOString(), error: { sessionExpired: true } })
  })
})
