import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet } from "../../test/db.js"
import { externalBulkSyncs, noteSets } from "../../db/schema.js"
import type { BulkSyncRun } from "../../app/_components/bulk-sync-model.js"
import { CHECK_STALE_MS } from "../../app/_components/sync-check-model.js"

// The check reads a real portal; these tests cover what is stored around it.
const readPortal = vi.fn()
vi.mock("./browser-sink", () => ({
  portalSink: () => ({ readPortal, ingest: vi.fn() }),
}))
vi.mock("./ingest-files", () => ({
  loadIngestFiles: vi.fn(async () => []),
  hasPartToSend: vi.fn(async () => true),
}))
vi.mock("@/lib/note-set-approval", () => ({ isApprovalCurrent: vi.fn(async () => true) }))
vi.mock("@/lib/metrics/external", async (original) => ({
  ...(await original<typeof import("@/lib/metrics/external")>()),
  recordExternalVoices: vi.fn(),
}))

const { answerBulkRun, bulkQueueItems, cancelBulkRun, readOrgBulkRun, runBulkCheck, startBulkCheck } = await import(
  "./bulk-sync.js"
)
const { takeNextCheck } = await import("./check-queue.js")
const { readSyncRequest, stopSyncQueueTimers } = await import("./sync-queue.js")
const { loadActivity } = await import("../activity.js")

const ORG = "org-a"
const ENTRY = {
  externalId: "abcdefghij12",
  title: "Loch Lomond",
  arranger: null,
  archiveNumber: "112",
  fileCount: 14,
  noteSetId: null,
}
const NO_ARCHIVE = { state: "ok", voices: null, voicesIncomplete: null, archive: { entries: [], complete: true } }
const WITH_ENTRY = { ...NO_ARCHIVE, archive: { entries: [ENTRY], complete: true } }

async function ready(title: string, patch: Partial<typeof noteSets.$inferInsert> = {}): Promise<string> {
  return seedNoteSet({ orgId: ORG, title, pipelineStatus: "done", approvedAt: new Date(), ...patch })
}

async function row(id: string) {
  const [r] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, id))
  return r
}

async function rows(ids: string[]) {
  return Promise.all(ids.map(row))
}

async function stored(): Promise<BulkSyncRun | null> {
  const [r] = await connectTestDb().select().from(externalBulkSyncs).where(eq(externalBulkSyncs.orgId, ORG))
  return (r?.run as BulkSyncRun | undefined) ?? null
}

/** Store a running check without starting its run, so the test runs it itself. */
async function checking(sets: Array<{ id: string; title: string }>, patch: Partial<BulkSyncRun> = {}): Promise<BulkSyncRun> {
  const run = {
    state: "checking",
    id: "run-1",
    startedAt: new Date().toISOString(),
    pages: "all",
    sets,
    ...patch,
  } as BulkSyncRun
  await connectTestDb()
    .insert(externalBulkSyncs)
    .values({ orgId: ORG, run })
    .onConflictDoUpdate({ target: externalBulkSyncs.orgId, set: { run } })
  return run
}

/** Three approved sets, the first and the last with the same title and arranger. */
async function threeSets() {
  const a = await ready("Loch Lomond", { arranger: ["Frank Ticheli"] })
  const b = await ready("Stille natt")
  const c = await ready("Loch Lomond", { arranger: ["Frank Ticheli"] })
  return [
    { id: a, title: "Loch Lomond" },
    { id: b, title: "Stille natt" },
    { id: c, title: "Loch Lomond" },
  ]
}

describe.skipIf(!hasTestDb)("stored bulk upload", () => {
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

  it("stores the run at once, shows it in the activity, and lets no second run start", async () => {
    const sets = await threeSets()
    // Answers only when the test says so: until then the check stays open.
    let answer: (value: unknown) => void = () => {}
    readPortal.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const run = await startBulkCheck(ORG, await rows(sets.map((s) => s.id)), "approved")
    expect(run).toMatchObject({ state: "checking", pages: "approved", sets })
    expect(await readOrgBulkRun(ORG)).toEqual(run)
    const activity = await loadActivity(ORG)
    expect(activity.sync.map((i) => [i.id, i.status, i.bulk?.sets.length])).toEqual([[run?.id, "checking", 3]])

    // The org's open run is the one everyone sees.
    expect(await startBulkCheck(ORG, await rows([sets[1].id]), "all")).toBeNull()
    expect((await stored())?.id).toBe(run?.id)

    // Let the background run end, so it gives this machine's browser back.
    answer({ state: "missing" })
    await vi.waitFor(async () => expect((await stored())?.state).toBe("failed"))
  })

  it("queues every set itself when there is nothing to choose, same titles in one entry", async () => {
    const sets = await threeSets()
    readPortal.mockResolvedValue(NO_ARCHIVE)
    await runBulkCheck(ORG, await checking(sets))
    expect(await stored()).toBeNull()
    const [a, b, c] = await rows(sets.map((s) => s.id))
    // Queued, whatever the queue has made of them since (it runs the mocked sink).
    for (const r of [a, b, c]) expect(r.externalIngestQueuedAt).not.toBeNull()
    expect(readSyncRequest(a.externalSyncRequest)).toMatchObject({ targetExternalId: null, sameAs: null })
    expect(readSyncRequest(c.externalSyncRequest).sameAs).toBe(a.id)
    // In the run's order.
    expect(a.externalIngestQueuedAt!.getTime()).toBeLessThan(b.externalIngestQueuedAt!.getTime())
    expect(b.externalIngestQueuedAt!.getTime()).toBeLessThan(c.externalIngestQueuedAt!.getTime())
  })

  it("waits for an answer when an entry in the portal looks like a set, however long", async () => {
    const sets = await threeSets()
    readPortal.mockResolvedValue(WITH_ENTRY)
    await runBulkCheck(ORG, await checking(sets, { pages: "approved" } as Partial<BulkSyncRun>))
    for (const r of await rows(sets.map((s) => s.id))) expect(r.externalIngestStatus).toBe("idle")

    // Read a week later, from any page: the question is still there.
    const run = await readOrgBulkRun(ORG, Date.now() + 7 * 24 * 60 * 60_000)
    expect(run?.state).toBe("confirm")
    const matches = run?.state === "confirm" ? run.matches : []
    expect(matches.find((m) => m.noteSetId === sets[0].id)?.candidates[0].externalId).toBe(ENTRY.externalId)
    expect(matches.find((m) => m.noteSetId === sets[2].id)?.sameAs).toBe(sets[0].id)

    // The header's queue carries what the director answers, for all the sets.
    const [item] = await bulkQueueItems(ORG)
    expect(item).toMatchObject({ id: "run-1", status: "confirm", title: "3 notesett" })
    expect(item.bulk?.matches).toEqual(matches)

    // The answer queues every set, with the chosen entry and the pages asked for.
    const result = await answerBulkRun(ORG, "run-1", [], { [sets[0].id]: ENTRY.externalId })
    expect(result?.queued).toEqual(sets.map((s) => s.id))
    expect(await stored()).toBeNull()
    const [a, , c] = await rows(sets.map((s) => s.id))
    expect(readSyncRequest(a.externalSyncRequest)).toMatchObject({
      targetExternalId: ENTRY.externalId,
      pages: "approved",
    })
    expect(readSyncRequest(c.externalSyncRequest)).toMatchObject({ targetExternalId: null, sameAs: a.id })
  })

  it("takes one answer only", async () => {
    const sets = await threeSets()
    readPortal.mockResolvedValue(WITH_ENTRY)
    await runBulkCheck(ORG, await checking(sets))
    const [first, second] = await Promise.all([
      answerBulkRun(ORG, "run-1", [], {}),
      answerBulkRun(ORG, "run-1", [], { [sets[0].id]: ENTRY.externalId }),
    ])
    expect([first, second].filter((r) => r !== null)).toHaveLength(1)
    // And none for a run that is not the stored one.
    expect(await answerBulkRun(ORG, "other-run", [], {})).toBeNull()
  })

  it("leaves out a set that may no longer be uploaded when the answer comes", async () => {
    const sets = await threeSets()
    readPortal.mockResolvedValue(WITH_ENTRY)
    await runBulkCheck(ORG, await checking(sets))
    await connectTestDb().update(noteSets).set({ title: "" }).where(eq(noteSets.id, sets[1].id))
    const result = await answerBulkRun(ORG, "run-1", [], {})
    expect(result?.queued).toEqual([sets[0].id, sets[2].id])
    expect(result?.rejected).toEqual([expect.objectContaining({ noteSetId: sets[1].id, code: "MISSING_TITLE" })])
  })

  it("ends as failed when the stored login no longer works, and a new run replaces it", async () => {
    const sets = await threeSets()
    readPortal.mockResolvedValue({ state: "missing" })
    await runBulkCheck(ORG, await checking(sets))
    const failed = await stored()
    expect(failed?.state === "failed" && failed.error.code).toBe("SESSION_EXPIRED")
    for (const r of await rows(sets.map((s) => s.id))) expect(r.externalIngestStatus).toBe("idle")
    const [item] = await bulkQueueItems(ORG)
    expect(item.status).toBe("failed")
    expect(item.error?.sessionExpired).toBe(true)

    // After a new login the director starts again: the failure does not block it.
    readPortal.mockResolvedValue(WITH_ENTRY)
    const again = await startBulkCheck(ORG, await rows(sets.map((s) => s.id)), "all")
    expect(again?.state).toBe("checking")
    await vi.waitFor(async () => expect((await stored())?.state).toBe("confirm"))
    expect((await stored())?.id).toBe(again?.id)
  })

  it("lets one machine take the run, once", async () => {
    const sets = await threeSets()
    await checking(sets)
    expect(await takeNextCheck()).toMatchObject({ kind: "bulk", orgId: ORG })
    expect(await takeNextCheck()).toBeNull()
    // Taken, so it counts as running and no second run starts.
    expect(await startBulkCheck(ORG, await rows(sets.map((s) => s.id)), "all")).toBeNull()
  })

  it("replaces a check that lost its machine", async () => {
    const sets = await threeSets()
    const long = new Date(Date.now() - CHECK_STALE_MS - 1_000).toISOString()
    await checking(sets, { startedAt: long, takenAt: long } as Partial<BulkSyncRun>)
    expect((await readOrgBulkRun(ORG))?.state).toBe("failed")
    readPortal.mockResolvedValue(WITH_ENTRY)
    const again = await startBulkCheck(ORG, await rows(sets.map((s) => s.id)), "all")
    expect(again).not.toBeNull()
    await vi.waitFor(async () => expect((await stored())?.state).toBe("confirm"))
  })

  it("writes nothing once the run was cancelled", async () => {
    const sets = await threeSets()
    const run = await checking(sets)
    let answer: (value: unknown) => void = () => {}
    readPortal.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const running = runBulkCheck(ORG, run)
    await cancelBulkRun(ORG, run.id)
    answer(NO_ARCHIVE)
    await running
    expect(await stored()).toBeNull()
    for (const r of await rows(sets.map((s) => s.id))) expect(r.externalIngestStatus).toBe("idle")
  })

  it("drops a waiting question on cancel, and keeps another org's run", async () => {
    const sets = await threeSets()
    readPortal.mockResolvedValue(WITH_ENTRY)
    await runBulkCheck(ORG, await checking(sets))
    await cancelBulkRun("org-b", "run-1")
    expect((await stored())?.state).toBe("confirm")
    expect(await readOrgBulkRun("org-b")).toBeNull()
    await cancelBulkRun(ORG, "run-1")
    expect(await stored()).toBeNull()
    expect(await answerBulkRun(ORG, "run-1", [], {})).toBeNull()
  })
})
