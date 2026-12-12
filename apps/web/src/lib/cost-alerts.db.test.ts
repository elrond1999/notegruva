import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb } from "../test/db.js"
import { inArray } from "drizzle-orm"
import { stageTimings } from "../db/schema.js"
import { createId } from "./ids.js"

const { checkWorkerHours, judgeWorkerHours, __resetCostAlertsForTests } = await import("./cost-alerts.js")

const HOUR = 3_600_000

async function seedLife(group: string, hours: number, hoursAgo: number): Promise<void> {
  const db = connectTestDb()
  await db.insert(stageTimings).values({
    id: createId(),
    stage: "machine.life",
    durationMs: Math.round(hours * HOUR),
    detail: { machine: { id: `m-${createId()}`, group }, signal: "SIGTERM" },
    recordedAt: new Date(Date.now() - hoursAgo * HOUR),
  })
}

/** Page work as one `worker.page` row of this many hours. */
async function seedPageWork(group: string, hours: number, hoursAgo: number, concurrency = 1): Promise<void> {
  const db = connectTestDb()
  await db.insert(stageTimings).values({
    id: createId(),
    stage: "worker.page",
    durationMs: Math.round(hours * HOUR),
    detail: { machine: { id: `m-${createId()}`, group }, concurrency },
    recordedAt: new Date(Date.now() - hoursAgo * HOUR),
  })
}

describe("judgeWorkerHours", () => {
  const limits = { idleHours: 4, totalHours: 48 }

  it("stays quiet on a busy day: the printer day of 2026-11-20 that fired the old alert", () => {
    expect(judgeWorkerHours(13.2, 10, limits)).toBeNull()
  })

  it("says idle when the idle hours pass the limit and are more than half", () => {
    expect(judgeWorkerHours(7.4, 0.7, limits)).toBe("idle")
  })

  it("stays quiet when many idle hours are a small share of a very busy day", () => {
    expect(judgeWorkerHours(40, 30, limits)).toBeNull()
  })

  it("stays quiet when the workers did nothing but ran for a short time", () => {
    expect(judgeWorkerHours(3, 0, limits)).toBeNull()
  })

  it("says total above the cap, however busy", () => {
    expect(judgeWorkerHours(50, 45, limits)).toBe("total")
  })

  it("says idle, not total, when both hold", () => {
    expect(judgeWorkerHours(100, 10, limits)).toBe("idle")
  })

  it("reads page hours above the alive hours as no idle time", () => {
    expect(judgeWorkerHours(5, 9, limits)).toBeNull()
  })
})

describe.skipIf(!hasTestDb)("checkWorkerHours (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    __resetCostAlertsForTests()
    await resetDb()
    // resetDb leaves stage_timings alone.
    await connectTestDb()
      .delete(stageTimings)
      .where(inArray(stageTimings.stage, ["machine.life", "worker.page", "omr.page"]))
  })

  it("stays quiet on a normal day", async () => {
    await seedLife("worker", 1.5, 2)
    await seedLife("worker", 4, 10)
    await seedPageWork("worker", 4, 5)
    expect(await checkWorkerHours()).toMatchObject({
      hours: 5.5,
      busyHours: 4,
      idleHours: 1.5,
      lives: 2,
      pages: 1,
      alert: null,
    })
  })

  it("counts the OMR machine with the workers: its hours, and the pages it read", async () => {
    await seedLife("worker", 2, 3)
    await seedPageWork("worker", 1.5, 3)
    await seedLife("omr", 1, 2)
    await connectTestDb().insert(stageTimings).values({
      id: createId(),
      stage: "omr.page",
      durationMs: Math.round(0.5 * HOUR),
      detail: { machine: { id: "o", group: "omr" } },
      recordedAt: new Date(Date.now() - 2 * HOUR),
    })
    expect(await checkWorkerHours()).toMatchObject({ hours: 3, busyHours: 2, idleHours: 1, lives: 2, pages: 2, alert: null })
  })

  it("alerts when the OMR machine ran for hours and read nothing", async () => {
    for (let i = 0; i < 3; i++) await seedLife("omr", 2, i + 1)
    expect(await checkWorkerHours()).toMatchObject({ hours: 6, busyHours: 0, alert: "idle" })
  })

  it("stays quiet on a day with many hours when most of them went to pages", async () => {
    for (let i = 0; i < 5; i++) await seedLife("worker", 3, i + 1)
    await seedPageWork("worker", 11, 2)
    expect(await checkWorkerHours()).toMatchObject({ hours: 15, busyHours: 11, alert: null })
  })

  it("alerts when the workers were mostly idle for more than the limit, once per hour", async () => {
    for (let i = 0; i < 3; i++) await seedLife("worker", 2, i + 1)
    await seedPageWork("worker", 0.5, 2)
    expect(await checkWorkerHours()).toMatchObject({ hours: 6, busyHours: 0.5, idleHours: 5.5, alert: "idle" })
    expect((await checkWorkerHours()).alert).toBeNull()
    expect((await checkWorkerHours(Date.now() + 2 * HOUR)).alert).toBe("idle")
  })

  it("alerts when the workers ran more than the cap, busy or not", async () => {
    for (let i = 0; i < 5; i++) await seedLife("worker", 10, i + 1)
    await seedPageWork("worker", 45, 2)
    expect(await checkWorkerHours()).toMatchObject({ hours: 50, busyHours: 45, alert: "total" })
  })

  it("counts a page that shared its worker as part of the time", async () => {
    await seedLife("worker", 2, 1)
    await seedPageWork("worker", 1, 1, 2)
    await seedPageWork("worker", 1, 1, 2)
    expect(await checkWorkerHours()).toMatchObject({ hours: 2, busyHours: 1, pages: 2 })
  })

  it("counts only the part of a lifetime inside the 24 hours (the false alert of 2026-12-12)", async () => {
    // A 4 hour OMR run that stopped 23 hours ago: its pages were read mostly
    // before the window, so only its last hour counts.
    await seedLife("omr", 4, 23)
    await seedLife("omr", 4, 19)
    await connectTestDb().insert(stageTimings).values({
      id: createId(),
      stage: "omr.page",
      durationMs: Math.round(4 * HOUR),
      detail: { machine: { id: "o", group: "omr" } },
      recordedAt: new Date(Date.now() - 20 * HOUR),
    })
    const result = await checkWorkerHours()
    expect(result.hours).toBeCloseTo(5, 3)
    expect(result).toMatchObject({ busyHours: 4, lives: 2, alert: null })
  })

  it("counts only worker machines of the last 24 hours", async () => {
    await seedLife("web", 20, 1)
    await seedLife("sync", 20, 1)
    await seedLife("worker", 20, 30)
    await seedLife("worker", 2, 1)
    await seedPageWork("web", 5, 1)
    await seedPageWork("worker", 5, 30)
    await seedPageWork("worker", 1, 1)
    expect(await checkWorkerHours()).toMatchObject({ hours: 2, busyHours: 1, lives: 1, pages: 1, alert: null })
  })
})
