import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { and, eq } from "drizzle-orm"
import { files, stageRuns } from "../db/schema.js"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"

// Reading the strips is core's (margin-lines.pixel.test.ts); this is which
// pages are read and what is stored.
const unreadable = new Set<string>()
vi.mock("@/lib/storage", () => ({
  detectModeFromUrl: () => "local",
  getStorage: () => ({
    read: async (id: string) => {
      if (unreadable.has(id)) throw new Error("no such blob")
      return Buffer.from(id)
    },
  }),
}))
const margins = { marginLines: [{ text: "Ordrenummer 000049457", side: "left" }], imageWidth: 2000, imageHeight: 3000 }
vi.mock("@notegruva/core/pipeline/stages/extract-stage", () => ({ readPageMargins: async () => margins }))

const { pagesWithoutMargins, readAndStoreMargins } = await import("./margin-read.js")

describe.skipIf(!hasTestDb)("reading the margins of older pages", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(() => disconnectTestDb())
  beforeEach(async () => {
    unreadable.clear()
    await resetDb()
  })

  async function seedRead(noteSetId: string, result: Record<string, unknown>) {
    const id = await seedFile({ noteSetId, status: "done", withStages: true })
    const db = connectTestDb()
    await db.update(files).set({ cleanedBlobUrl: `/local/${id}` }).where(eq(files.id, id))
    await db
      .update(stageRuns)
      .set({ status: "done", result })
      .where(and(eq(stageRuns.fileId, id), eq(stageRuns.stage, "extract")))
    return id
  }
  const resultOf = async (id: string) =>
    (
      await connectTestDb().query.stageRuns.findFirst({
        where: and(eq(stageRuns.fileId, id), eq(stageRuns.stage, "extract")),
      })
    )?.result

  it("adds the margins to a page without them, and leaves the rest of its result", async () => {
    const set = await seedNoteSet()
    const old = await seedRead(set, { ocrText: "Mambo" })
    const done = await seedRead(set, { ocrText: "Mambo", marginLines: [] })
    const ignored = await seedRead(set, { ocrText: "Mambo" })
    await connectTestDb().update(files).set({ ignoredAt: new Date() }).where(eq(files.id, ignored))

    const pages = await pagesWithoutMargins()
    expect(pages.map((p) => p.id)).toEqual([old])
    expect(await readAndStoreMargins(pages)).toEqual({ read: 1, withText: 1, failed: 0 })
    expect(await resultOf(old)).toEqual({ ocrText: "Mambo", ...margins })
    expect(await resultOf(done)).toEqual({ ocrText: "Mambo", marginLines: [] })
    expect(await pagesWithoutMargins()).toEqual([])
  })

  it("keeps a page that cannot be read for the next run", async () => {
    const id = await seedRead(await seedNoteSet(), { ocrText: "Mambo" })
    unreadable.add(id)
    expect(await readAndStoreMargins(await pagesWithoutMargins())).toEqual({ read: 0, withText: 0, failed: 1 })
    expect(await pagesWithoutMargins()).toHaveLength(1)
  })
})
