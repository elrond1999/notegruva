import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { eq, inArray } from "drizzle-orm"
import { files } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { countRescanPages, loadRescanList, setRescanRequested } from "./rescan.js"

const horn2 = { name: "Horn", key: "F", voice: 2 }

describe.skipIf(!hasTestDb)("rescan flags", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  async function seedVoicePage(noteSetId: string, sortOrder: number, extra: Partial<typeof files.$inferInsert> = {}) {
    const db = connectTestDb()
    const id = await seedFile({ noteSetId, status: "done", sortOrder })
    await db
      .update(files)
      .set({ pageCategory: "instrument", assignedInstrument: horn2, ...extra })
      .where(eq(files.id, id))
    return id
  }

  it("flags only the set's own pages, never a duplicate, and keeps the first asker", async () => {
    const db = connectTestDb()
    const set = await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "done" })
    const other = await seedNoteSet({ title: "Annet", pipelineStatus: "done" })
    const a = await seedVoicePage(set, 0)
    const dup = await seedVoicePage(set, 1, { duplicateOfId: a })
    const foreign = await seedVoicePage(other, 0)

    expect(await setRescanRequested({ noteSetId: set, fileIds: [a, dup, foreign], requested: true, by: "a@x.no" })).toBe(1)
    expect(await setRescanRequested({ noteSetId: set, fileIds: [a], requested: true, by: "b@x.no" })).toBe(0)

    const rows = await db
      .select({ id: files.id, by: files.rescanRequestedBy })
      .from(files)
      .where(inArray(files.id, [a, dup, foreign]))
    expect(Object.fromEntries(rows.map((r) => [r.id, r.by]))).toEqual({ [a]: "a@x.no", [dup]: null, [foreign]: null })
  })

  it("takes the approval off the flagged page's older versions", async () => {
    const db = connectTestDb()
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const a = await seedVoicePage(set, 0)
    const older = await seedVoicePage(set, 1, { duplicateOfId: a, pageApprovedAt: new Date(), pageApprovedBy: "a@x.no" })
    const b = await seedVoicePage(set, 2, { pageApprovedAt: new Date() })

    await setRescanRequested({ noteSetId: set, fileIds: [a], requested: true, by: "a@x.no" })

    const rows = await db.select().from(files).where(inArray(files.id, [older, b]))
    const approved = Object.fromEntries(rows.map((r) => [r.id, r.pageApprovedAt !== null]))
    expect(approved).toEqual({ [older]: false, [b]: true })
  })

  it("lists and counts flagged pages until the page becomes a duplicate", async () => {
    const db = connectTestDb()
    const set = await seedNoteSet({ title: "Loch Lomond", pipelineStatus: "done" })
    await seedVoicePage(set, 0)
    const p2 = await seedVoicePage(set, 1)
    await setRescanRequested({ noteSetId: set, fileIds: [p2], requested: true, by: null })

    expect(await countRescanPages("test-org")).toBe(1)
    const list = await loadRescanList("test-org")
    expect(list).toHaveLength(1)
    expect(list[0]?.voices.map((v) => [v.label, v.pages.map((p) => p.id), v.totalPages])).toEqual([
      ["Horn 2 (F)", [p2], 2],
    ])

    // A new scan wins: the flagged page is now its older version.
    const fresh = await seedVoicePage(set, 1)
    await db.update(files).set({ duplicateOfId: fresh }).where(eq(files.id, p2))
    expect(await countRescanPages("test-org")).toBe(0)
    expect(await loadRescanList("test-org")).toEqual([])
  })

  it("clears only flagged pages", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const a = await seedVoicePage(set, 0)
    const b = await seedVoicePage(set, 1)
    await setRescanRequested({ noteSetId: set, fileIds: [a], requested: true, by: null })
    expect(await setRescanRequested({ noteSetId: set, fileIds: [a, b], requested: false, by: null })).toBe(1)
    expect(await countRescanPages("test-org")).toBe(0)
  })
})
