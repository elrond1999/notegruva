import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq, inArray } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, ingestBatches, stageRuns } from "../db/schema.js"
import { createId } from "./ids.js"

const kickProcessing = vi.fn(async () => ({ mode: "idle", pending: 0 }))
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickProcessing, kickReadyCheck: vi.fn() }))

const { rerunStagingOcr, readEditedStagingPages, setStagingIgnored, setStagingRescan } = await import(
  "./staging-page-actions.js"
)
const { loadStagingArea, countUnsortedPages } = await import("./staging-area.js")
const { loadRescanList, countRescanPages } = await import("./rescan.js")

const ORG = "org-a"

/** A grouped batch whose holder keeps `count` read pages unsorted. */
async function stage(count: number, orgId = ORG): Promise<{ holderId: string; ids: string[] }> {
  const db = connectTestDb()
  const batchId = createId()
  const holderId = await seedNoteSet({ orgId, ingestBatchId: batchId })
  await db.insert(ingestBatches).values({
    id: batchId,
    orgId,
    channel: "sftp",
    status: "grouped",
    quietAt: new Date(),
    stagingNoteSetId: holderId,
    unsortedPages: count,
  })
  const ids: string[] = []
  for (let i = 0; i < count; i++) {
    const id = await seedFile({ noteSetId: holderId, status: "done", sortOrder: i, withStages: true })
    await db.update(files).set({ rawBlobUrl: "blob://raw" }).where(eq(files.id, id))
    ids.push(id)
  }
  return { holderId, ids }
}

describe.skipIf(!hasTestDb)("re-run OCR on unsorted pages (DB integration)", () => {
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

  it("queues the picked pages for a raw read and kicks each holder", async () => {
    const a = await stage(3)
    const b = await stage(1)
    const queued = await rerunStagingOcr(ORG, [a.ids[0], a.ids[2], b.ids[0]])

    expect(queued.get(a.holderId)?.sort()).toEqual([a.ids[0], a.ids[2]].sort())
    expect(queued.get(b.holderId)).toEqual([b.ids[0]])
    const rows = await connectTestDb()
      .select({ id: files.id, status: files.status, rerunMode: files.rerunMode })
      .from(files)
      .where(inArray(files.id, a.ids))
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(a.ids[0])).toMatchObject({ status: "pending", rerunMode: "raw" })
    expect(byId.get(a.ids[1])).toMatchObject({ status: "done", rerunMode: null })
    expect(kickProcessing).toHaveBeenCalledTimes(2)
  })

  it("skips pages of another org and pages in a note set", async () => {
    const other = await stage(1, "org-b")
    const setId = await seedNoteSet({ orgId: ORG })
    const inSet = await seedFile({ noteSetId: setId, status: "done" })
    const queued = await rerunStagingOcr(ORG, [other.ids[0], inSet])

    expect(queued.size).toBe(0)
    expect(kickProcessing).not.toHaveBeenCalled()
  })

  it("ignores pages: shown apart, not counted, and back with Ta med igjen", async () => {
    const a = await stage(3)
    const changed = await setStagingIgnored(ORG, [a.ids[0]], true)
    expect(changed.get(a.holderId)).toEqual([a.ids[0]])

    const area = await loadStagingArea(ORG)
    expect(area.ignored.map((p) => p.id)).toEqual([a.ids[0]])
    expect(area.sections.flatMap((x) => x.pages.map((p) => p.id))).not.toContain(a.ids[0])
    expect(await countUnsortedPages(ORG)).toBe(2)

    await setStagingIgnored(ORG, [a.ids[0]], false)
    expect((await loadStagingArea(ORG)).ignored).toEqual([])
    expect(await countUnsortedPages(ORG)).toBe(3)
  })

  it("marks unsorted pages for a rescan and lists them under Usorterte sider", async () => {
    const a = await stage(2)
    const changed = await setStagingRescan(ORG, a.ids, true, "dirigent@example.com")
    expect(changed.get(a.holderId)).toBe(2)
    expect(await countRescanPages(ORG)).toBe(2)
    const [set] = await loadRescanList(ORG)
    expect(set.noteSetId).toBe(a.holderId)
    expect(set.href).toBe("/filer?fane=usorterte")
    expect(set.title?.startsWith("Usorterte sider")).toBe(true)
    expect((await loadStagingArea(ORG)).sections[0].pages.every((p) => p.rescanRequested)).toBe(true)
  })

  it("reads turned pages from the edited image, extract only", async () => {
    const db = connectTestDb()
    const a = await stage(2)
    await db.update(files).set({ imageEditedAt: new Date(), cleanedBlobUrl: "blob://cleaned" }).where(eq(files.id, a.ids[0]))
    await db.update(stageRuns).set({ status: "done" }).where(inArray(stageRuns.fileId, a.ids))
    const queued = await readEditedStagingPages(ORG, a.ids)

    // Only the edited page: the other one has nothing new to read.
    expect(queued.get(a.holderId)).toEqual([a.ids[0]])
    const [row] = await db.select().from(files).where(eq(files.id, a.ids[0]))
    expect(row).toMatchObject({ status: "pending", rerunMode: null })
    const runs = await db.select().from(stageRuns).where(eq(stageRuns.fileId, a.ids[0]))
    expect(Object.fromEntries(runs.map((r) => [r.stage, r.status]))).toEqual({
      orient: "done",
      clean: "done",
      extract: "pending",
    })
    expect(kickProcessing).toHaveBeenCalledTimes(1)
  })
})
