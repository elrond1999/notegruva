import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../../test/db.js"
import { stageTimings, storageUsage } from "../../db/schema.js"
import { createId } from "../ids.js"
import type { BlobStorage } from "../storage/types.js"

const { orgCostReport, readServiceCost } = await import("./service-cost.js")
const { measureStorage, readStorageUse, snapshotStorage, UNKNOWN_ORG } = await import("./storage-usage.js")

const window = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-01T00:00:00Z") }
const IN = new Date("2026-11-10T12:00:00Z")
const OUT = new Date("2026-12-02T12:00:00Z")
const isDemo = async (orgId: string) => orgId === "demo"
const worker = { id: "w", group: "worker", cpus: 4, memoryMb: 8192 }

async function seedTiming(stage: string, over: Partial<typeof stageTimings.$inferInsert> = {}): Promise<void> {
  await connectTestDb()
    .insert(stageTimings)
    .values({ id: createId(), stage, durationMs: 3_600_000, recordedAt: IN, ...over })
}

async function seedWorkedSet(orgId: string, hours: number, at = IN): Promise<string> {
  const noteSetId = await seedNoteSet({ orgId, title: `Set of ${orgId}`, createdAt: new Date("2026-11-05T00:00:00Z") })
  const fileId = await seedFile({ noteSetId, status: "done" })
  await seedTiming("worker.page", {
    fileId,
    noteSetId,
    durationMs: hours * 3_600_000,
    recordedAt: at,
    detail: { machine: worker, concurrency: 1 },
  })
  return noteSetId
}

describe.skipIf(!hasTestDb)("readServiceCost", () => {
  beforeAll(() => {
    connectTestDb()
  })
  beforeEach(resetDb)
  afterAll(disconnectTestDb)

  it("splits a month between orgs and adds up to the whole", async () => {
    await seedWorkedSet("a", 3)
    await seedWorkedSet("b", 1)
    await seedTiming("machine.life", { detail: { machine: { group: "web", cpus: 1, memoryMb: 2048 } } })
    const cost = await readServiceCost(window, { isDemo, storage: new Map([["a", 3e9], ["b", 1e9], [UNKNOWN_ORG, 4e9]]) })

    const [a, b] = cost.orgs
    expect(a?.computeUsd).toBeCloseTo(3 * (b?.computeUsd ?? 0))
    expect(a?.fixedUsd).toBeCloseTo(b?.fixedUsd ?? 0)
    expect(a?.storageUsd).toBeCloseTo(3 * (b?.storageUsd ?? 0))
    expect(cost.payingOrgs).toBe(2)
    expect(cost.totalUsd).toBeCloseTo(cost.fixedUsd + (cost.storage?.usd ?? 0) + cost.work.sets.reduce((s, x) => s + x.totalUsd, 0))
  })

  it("counts only work inside the window", async () => {
    await seedWorkedSet("a", 3)
    await seedWorkedSet("a", 5, OUT)
    const cost = await readServiceCost(window, { isDemo, storage: null })
    expect(cost.work.sets).toHaveLength(1)
    expect(cost.storage).toBeNull()
  })

  it("shows an org only its own numbers", async () => {
    const own = await seedWorkedSet("a", 1)
    await seedWorkedSet("b", 9)
    const cost = await readServiceCost(window, { isDemo, storage: null })
    const report = orgCostReport(cost, "a")
    expect(report?.sets.map((s) => s.id)).toEqual([own])
    expect(JSON.stringify(report)).not.toContain("Set of b")
    const fixed = report?.fixed.reduce((s, c) => s + c.usd, 0)
    expect(fixed).toBeCloseTo(cost.fixedUsd / 2)
    expect(orgCostReport(cost, "unknown")).toBeNull()
  })

  it("leaves a demo, and an org that came later, out of the fixed cost", async () => {
    await seedWorkedSet("a", 1)
    await seedWorkedSet("demo", 1)
    await seedNoteSet({ orgId: "later", createdAt: OUT })
    const cost = await readServiceCost(window, { isDemo, storage: null })
    expect(cost.orgs.map((o) => [o.orgId, o.fixedUsd > 0])).toEqual([
      ["a", true],
      ["demo", false],
    ])
  })

  it("shares the work of deleted sets by use", async () => {
    await seedWorkedSet("a", 1)
    await seedTiming("worker.page", { noteSetId: "gone", fileId: "gone", detail: { machine: worker, concurrency: 1 } })
    const cost = await readServiceCost(window, { isDemo, storage: null })
    expect(cost.orgs[0]?.deletedSetsUsd).toBeGreaterThan(0)
    expect(cost.orgs[0]?.deletedSetsUsd).toBeCloseTo(cost.work.deletedSets.totalUsd)
  })
})

describe.skipIf(!hasTestDb)("storage counts", () => {
  beforeAll(() => {
    connectTestDb()
  })
  beforeEach(resetDb)
  afterAll(disconnectTestDb)

  it("gives a page's and a source's bytes to the org, and the rest to nobody", async () => {
    const noteSetId = await seedNoteSet({ orgId: "a" })
    const fileId = await seedFile({ noteSetId, sourceId: "src" })
    await seedFile({ noteSetId, sourceId: "src" })
    const listBlobs = async () => [
      { id: fileId, bytes: 10 },
      { id: fileId, bytes: 5 },
      { id: "src", bytes: 100 },
      { id: "gone", bytes: 7 },
    ]
    const use = await measureStorage({ listBlobs } as unknown as BlobStorage)
    expect(use).toEqual(new Map([["a", 115], [UNKNOWN_ORG, 7]]))
    expect(await measureStorage({} as unknown as BlobStorage)).toBeNull()
  })

  it("counts once a day, and a failure does not throw", async () => {
    const listBlobs = vi.fn(async () => [{ id: "x", bytes: 4 }])
    const storage = { listBlobs } as unknown as BlobStorage
    expect(await snapshotStorage(new Date("2026-11-10T08:00:00Z"), storage)).toBe(true)
    expect(await snapshotStorage(new Date("2026-11-10T09:00:00Z"), storage)).toBe(false)
    expect(listBlobs).toHaveBeenCalledTimes(1)
    const broken = { listBlobs: async () => Promise.reject(new Error("no")) } as unknown as BlobStorage
    expect(await snapshotStorage(new Date("2026-11-11T08:00:00Z"), broken)).toBe(false)
  })

  it("averages the days in the window, else takes the nearest one", async () => {
    expect(await readStorageUse(window)).toBeNull()
    const put = (day: string, bytes: number) => connectTestDb().insert(storageUsage).values({ day, orgId: "a", bytes })
    await put("2026-12-05", 90)
    expect(await readStorageUse(window)).toEqual(new Map([["a", 90]]))
    await put("2026-10-20", 10)
    expect(await readStorageUse(window)).toEqual(new Map([["a", 10]]))
    await put("2026-11-03", 20)
    await put("2026-11-04", 40)
    expect(await readStorageUse(window)).toEqual(new Map([["a", 30]]))
  })
})
