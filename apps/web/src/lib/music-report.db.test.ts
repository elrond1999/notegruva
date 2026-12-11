import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { manualActions, musicMatches, stageTimings } from "@/db/schema"
import { createId } from "@/lib/ids"
import { OMR_USD_PER_SECOND } from "@/lib/metrics/cost-prices"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "@/test/db"

const { readMusicReport } = await import("@/lib/music-report")

const window = { from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-08T00:00:00Z") }
const IN = new Date("2026-12-03T12:00:00Z")
const OUT = new Date("2026-11-20T12:00:00Z")
const ORG = "org-a"
const omr = { id: "m1", group: "omr", cpus: 2, memoryMb: 4096 }

describe.skipIf(!hasTestDb)("readMusicReport", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(disconnectTestDb)
  beforeEach(resetDb)

  it("is all zeros when nothing was read", async () => {
    expect(await readMusicReport(window)).toEqual({
      pagesRead: 0,
      pagesFailed: 0,
      readSec: 0,
      placed: 0,
      placedMovedOut: 0,
      suggested: 0,
      suggestionsTaken: 0,
      suggestionsRefused: 0,
      machineBoots: 0,
      machineLifeSec: 0,
      costUsd: 0,
    })
  })

  it("counts what was read, placed, moved out again, suggested, taken and refused, and what it cost", async () => {
    const db = connectTestDb()
    const setA = await seedNoteSet({ orgId: ORG, title: "A" })
    const setB = await seedNoteSet({ orgId: ORG, title: "B" })
    const page = async (noteSetId: string) => seedFile({ noteSetId, status: "done" })
    const stays = await page(setA)
    const movedOut = await page(setB) // placed in A, then moved to B by a person
    const suggested1 = await page(setB)
    const suggested2 = await page(setB)
    const old = await page(setA)

    const match = (fileId: string, placedAt: Date | null, createdAt = IN) =>
      db.insert(musicMatches).values({ fileId, noteSetId: setA, orgId: ORG, score: 40, placedAt, createdAt })
    await match(stays, IN)
    await match(movedOut, IN)
    await match(suggested1, null)
    await match(suggested2, null)
    await match(old, OUT, OUT)

    const read = (fileId: string, success: boolean, recordedAt = IN) =>
      db.insert(stageTimings).values({
        id: createId(),
        stage: "omr.page",
        fileId,
        noteSetId: setA,
        durationMs: 30_000,
        success,
        recordedAt,
        detail: { machine: omr, failed: !success },
      })
    await read(stays, true)
    await read(movedOut, true)
    await read(suggested1, true)
    await read(suggested2, false)
    await read(old, true, OUT)
    // The machine lived twice as long as it read.
    await db.insert(stageTimings).values({
      id: createId(),
      stage: "machine.life",
      durationMs: 240_000,
      recordedAt: IN,
      detail: { machine: omr, pagesProcessed: 4 },
    })

    const action = (name: string, fileIds: string[], after: Record<string, unknown>, createdAt = IN) =>
      db.insert(manualActions).values({ id: createId(), orgId: ORG, noteSetId: setA, action: name, fileIds, after, createdAt })
    await action("pages.place", [suggested1], { from: "music", target: "existing", moved: 1 })
    await action("pages.suggestion.dismiss", [suggested2], { dismissed: 1, from: "music" })
    // Not by music, and not in the window: neither counts.
    await action("pages.place", [stays, old], { from: "suggestion", target: "existing", moved: 2 })
    await action("pages.suggestion.dismiss", [old], { dismissed: 1 })
    await action("pages.place", [old], { from: "music", target: "existing", moved: 1 }, OUT)

    const report = await readMusicReport(window)
    expect(report).toMatchObject({
      pagesRead: 4,
      pagesFailed: 1,
      readSec: 120,
      placed: 2,
      placedMovedOut: 1,
      suggested: 2,
      suggestionsTaken: 1,
      suggestionsRefused: 1,
      machineBoots: 1,
      machineLifeSec: 240,
    })
    // 120 s of reading, on a machine that lived 240 s: the whole life is paid for.
    expect(report.costUsd).toBeCloseTo(240 * OMR_USD_PER_SECOND, 6)
  })
})
