import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq, inArray, isNull } from "drizzle-orm"
import { files, noteSets, stageRuns } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"

// The move itself is DB work; the worker it asks for afterwards (Phase 2 on
// both sets) and the demo-plan check (WorkOS) are replaced so the test stays
// on the rows it changed.
const analyzeWhenStill = vi.fn<(ids: string[], orgId: string) => void>()
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: async () => {} }))

const { movePages, applySplitSuggestion, dismissSplitSuggestion } = await import("./note-set-split.js")

describe.skipIf(!hasTestDb)("movePages", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    analyzeWhenStill.mockReset()
    await resetDb()
  })

  async function seedDoneSet(overrides: Partial<typeof noteSets.$inferInsert> = {}) {
    return seedNoteSet({ pipelineStatus: "done", storageMode: "local", ...overrides })
  }

  it("moves the picked pages and their stage runs to a new set with the same storage mode", async () => {
    const db = connectTestDb()
    const source = await seedDoneSet()
    const keep = await seedFile({ noteSetId: source, status: "done", sortOrder: 0, withStages: true })
    const move = await seedFile({ noteSetId: source, status: "done", sortOrder: 1, withStages: true })

    const result = await movePages("test-org", source, [move], { kind: "new" })

    expect(result.moved).toBe(1)
    expect(result.targetId).not.toBe(source)
    const target = await db.query.noteSets.findFirst({ where: eq(noteSets.id, result.targetId) })
    expect(target?.orgId).toBe("test-org")
    expect(target?.storageMode).toBe("local")
    expect(target?.pagesAddedAt).not.toBeNull()

    const rows = await db.select({ id: files.id, noteSetId: files.noteSetId }).from(files)
    expect(rows.find((r) => r.id === keep)?.noteSetId).toBe(source)
    expect(rows.find((r) => r.id === move)?.noteSetId).toBe(result.targetId)
    const runs = await db
      .select({ noteSetId: stageRuns.noteSetId })
      .from(stageRuns)
      .where(eq(stageRuns.fileId, move))
    expect(runs).toHaveLength(3)
    expect(runs.every((r) => r.noteSetId === result.targetId)).toBe(true)

    expect(analyzeWhenStill).toHaveBeenCalledExactlyOnceWith([source, result.targetId], "test-org")
  })

  it("moves into an existing set and stamps it with new pages", async () => {
    const db = connectTestDb()
    const source = await seedDoneSet()
    const target = await seedDoneSet()
    await seedFile({ noteSetId: source, status: "done" })
    const move = await seedFile({ noteSetId: source, status: "done" })

    const result = await movePages("test-org", source, [move], { kind: "existing", noteSetId: target })

    expect(result).toEqual({ targetId: target, moved: 1 })
    const row = await db.query.files.findFirst({ where: eq(files.id, move) })
    expect(row?.noteSetId).toBe(target)
    const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, target) })
    expect(set?.pagesAddedAt).not.toBeNull()
  })

  it("takes duplicate children along and cuts links that would cross sets", async () => {
    const db = connectTestDb()
    const source = await seedDoneSet()
    await seedFile({ noteSetId: source, status: "done" })
    const primary = await seedFile({ noteSetId: source, status: "done" })
    const child = await seedFile({ noteSetId: source, status: "done" })
    await db.update(files).set({ duplicateOfId: primary }).where(eq(files.id, child))
    const otherPrimary = await seedFile({ noteSetId: source, status: "done" })
    const orphan = await seedFile({ noteSetId: source, status: "done" })
    await db.update(files).set({ duplicateOfId: otherPrimary }).where(eq(files.id, orphan))

    const result = await movePages("test-org", source, [primary, orphan], { kind: "new" })

    expect(result.moved).toBe(3)
    const rows = await db
      .select({ id: files.id, noteSetId: files.noteSetId, duplicateOfId: files.duplicateOfId })
      .from(files)
      .where(inArray(files.id, [primary, child, otherPrimary, orphan]))
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(child)).toMatchObject({ noteSetId: result.targetId, duplicateOfId: primary })
    expect(byId.get(orphan)).toMatchObject({ noteSetId: result.targetId, duplicateOfId: null })
    expect(byId.get(otherPrimary)?.noteSetId).toBe(source)
  })

  it("clears the source's cover when the cover page leaves", async () => {
    const db = connectTestDb()
    const source = await seedDoneSet()
    await seedFile({ noteSetId: source, status: "done" })
    const cover = await seedFile({ noteSetId: source, status: "done" })
    await db.update(noteSets).set({ coverFileId: cover }).where(eq(noteSets.id, source))

    await movePages("test-org", source, [cover], { kind: "new" })

    const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, source) })
    expect(set?.coverFileId).toBeNull()
  })

  it("refuses to empty the source set", async () => {
    const source = await seedDoneSet()
    const only = await seedFile({ noteSetId: source, status: "done" })
    await expect(movePages("test-org", source, [only], { kind: "new" })).rejects.toThrow(/Velg færre sider/)
  })

  it("refuses while either set is processed for the first time", async () => {
    const busy = await seedDoneSet({ pipelineStatus: "analyzing", analyzedAt: null })
    await seedFile({ noteSetId: busy, status: "done" })
    const page = await seedFile({ noteSetId: busy, status: "done" })
    await expect(movePages("test-org", busy, [page], { kind: "new" })).rejects.toThrow(/ferdig behandlet/)

    const source = await seedDoneSet()
    await seedFile({ noteSetId: source, status: "done" })
    const movable = await seedFile({ noteSetId: source, status: "done" })
    await expect(
      movePages("test-org", source, [movable], { kind: "existing", noteSetId: busy }),
    ).rejects.toThrow(/ferdig behandlet/)
  })

  it("moves pages while both sets are analyzed again, stops those runs and keeps the results", async () => {
    const db = connectTestDb()
    const again = { pipelineStatus: "analyzing" as const, analyzedAt: new Date(Date.now() - 60_000) }
    const source = await seedDoneSet(again)
    const target = await seedDoneSet(again)
    const voice = { assignedInstrument: { name: "Flute", key: "C", voice: 1 }, assignedInstrumentSource: "auto" as const }
    const stays = await seedFile({ noteSetId: source, status: "done" })
    const move = await seedFile({ noteSetId: source, status: "done" })
    await db.update(files).set(voice).where(eq(files.noteSetId, source))
    for (const id of [source, target]) {
      await db.insert(stageRuns).values({ id: `analyze-${id}`, stage: "analyze", noteSetId: id, status: "processing" })
    }

    await movePages("test-org", source, [move], { kind: "existing", noteSetId: target })

    expect(await db.select().from(stageRuns).where(isNull(stageRuns.fileId))).toEqual([])
    for (const id of [source, target]) {
      const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, id) })
      expect(set).toMatchObject({ pipelineStatus: "file_processing", analyzedAt: again.analyzedAt })
      expect(set?.abortRequested).not.toBeNull()
    }
    const rows = await db.select().from(files).where(inArray(files.id, [stays, move]))
    expect(rows.map((r) => r.assignedInstrument)).toEqual([voice.assignedInstrument, voice.assignedInstrument])
  })

  it("refuses pages of another set, and sets of another org", async () => {
    const source = await seedDoneSet()
    await seedFile({ noteSetId: source, status: "done" })
    const other = await seedDoneSet({ orgId: "other-org" })
    const foreign = await seedFile({ noteSetId: other, status: "done" })
    await expect(movePages("test-org", source, [foreign], { kind: "new" })).rejects.toThrow(/Fant ikke/)
    await expect(movePages("other-org", source, [foreign], { kind: "new" })).rejects.toThrow(/Fant ikke/)
    expect(analyzeWhenStill).not.toHaveBeenCalled()
  })
})

describe.skipIf(!hasTestDb)("applySplitSuggestion", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    analyzeWhenStill.mockReset()
    await resetDb()
  })

  async function seedSuggestedSet(counts: number[]) {
    const db = connectTestDb()
    const source = await seedNoteSet({ pipelineStatus: "done", storageMode: "local" })
    const pieces = []
    let order = 0
    for (const [i, count] of counts.entries()) {
      const fileIds = []
      for (let j = 0; j < count; j++) {
        fileIds.push(await seedFile({ noteSetId: source, status: "done", sortOrder: order++, withStages: true }))
      }
      pieces.push({ fileIds, titleGuess: `Piece ${i + 1}`, confidence: 0.8 })
    }
    await db
      .update(noteSets)
      .set({ splitSuggestion: { pieces, detectedAt: new Date().toISOString() } })
      .where(eq(noteSets.id, source))
    return { source, pieces }
  }

  it("keeps the largest piece and moves each other piece to a new set, re-analyzing the source once", async () => {
    const db = connectTestDb()
    const { source, pieces } = await seedSuggestedSet([3, 5, 4])

    const results = await applySplitSuggestion("test-org", source)

    expect(results.map((r) => r.moved)).toEqual([3, 4])
    const rows = await db.select({ id: files.id, noteSetId: files.noteSetId }).from(files)
    const setOf = new Map(rows.map((r) => [r.id, r.noteSetId]))
    expect(pieces[1].fileIds.every((id) => setOf.get(id) === source)).toBe(true)
    expect(pieces[0].fileIds.every((id) => setOf.get(id) === results[0].targetId)).toBe(true)
    expect(pieces[2].fileIds.every((id) => setOf.get(id) === results[1].targetId)).toBe(true)
    expect(results[0].targetId).not.toBe(results[1].targetId)

    const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, source) })
    expect(set?.splitSuggestion).toBeNull()
    expect(analyzeWhenStill).toHaveBeenCalledExactlyOnceWith(
      [source, results[0].targetId, results[1].targetId],
      "test-org",
    )
  })

  it("applies a stale suggestion to the pages still in the set", async () => {
    const db = connectTestDb()
    const { source, pieces } = await seedSuggestedSet([3, 3])
    const elsewhere = await seedNoteSet({ pipelineStatus: "done", storageMode: "local" })
    await db.update(files).set({ noteSetId: elsewhere }).where(eq(files.id, pieces[1].fileIds[0]))

    const results = await applySplitSuggestion("test-org", source)
    expect(results.map((r) => r.moved)).toEqual([2])
  })

  it("refuses when nothing is left to split, and when the suggestion is gone", async () => {
    const db = connectTestDb()
    const { source, pieces } = await seedSuggestedSet([3, 3])
    await db.delete(stageRuns).where(inArray(stageRuns.fileId, pieces[1].fileIds))
    await db.delete(files).where(inArray(files.id, pieces[1].fileIds))
    await expect(applySplitSuggestion("test-org", source)).rejects.toThrow(/ikke lenger noe forslag/)

    const plain = await seedNoteSet({ pipelineStatus: "done" })
    await expect(applySplitSuggestion("test-org", plain)).rejects.toThrow(/ikke lenger noe forslag/)
    expect(analyzeWhenStill).not.toHaveBeenCalled()
  })

  it("dismissing stamps the set and keeps the suggestion", async () => {
    const db = connectTestDb()
    const { source } = await seedSuggestedSet([3, 3])
    await dismissSplitSuggestion("test-org", source)
    const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, source) })
    expect(set?.splitSuggestionDismissedAt).not.toBeNull()
    expect(set?.splitSuggestion).not.toBeNull()
  })
})
