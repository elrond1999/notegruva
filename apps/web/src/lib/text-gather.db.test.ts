import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { and, eq } from "drizzle-orm"
import { files, ingestBatches, manualActions, noteSets, pageGathers, stageRuns, stagingSuggestionDismissals } from "../db/schema.js"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import type { GatherRequest } from "./text-gather-types.js"

// The pages, the match and the moves are real; only the analysis they start
// and the plan check (WorkOS) are stand-ins.
const kickReadyCheck = vi.fn()
const rerunNoteSetPipeline = vi.fn<(id: string, orgId: string) => Promise<void>>(async () => {})
vi.mock("@/lib/ingest-kick", () => ({ kickReadyCheck }))
vi.mock("@/lib/reprocess", () => ({ rerunNoteSetPipeline }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: async () => {} }))

const { countGather, gatherPages, loadGatherLines, loadUndoableGather, undoGather } = await import("./text-gather.js")

const ORG = "test-org"
const HEIGHT = 3000

describe.skipIf(!hasTestDb)("gathering pages by a line of text", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(() => disconnectTestDb())
  beforeEach(async () => {
    kickReadyCheck.mockReset()
    rerunNoteSetPipeline.mockReset()
    await resetDb()
  })

  const seedSet = (title: string, overrides: Partial<typeof noteSets.$inferInsert> = {}) =>
    seedNoteSet({ orgId: ORG, title, pipelineStatus: "done", storageMode: "local", ...overrides })

  /** A holder of unsorted pages. */
  async function seedHolder(overrides: Partial<typeof ingestBatches.$inferInsert> = {}) {
    const holder = await seedNoteSet({ orgId: ORG, storageMode: "local" })
    await connectTestDb().insert(ingestBatches).values({
      id: `batch-${holder}`,
      orgId: ORG,
      status: "grouped",
      quietAt: new Date(),
      stagingNoteSetId: holder,
      unsortedPages: 1,
      outcome: [],
      ...overrides,
    })
    return holder
  }

  /** A read page with `text` printed `at` (0 top, 1 bottom) of the page. */
  async function seedPage(noteSetId: string, text: string, at = 0.05, extra: Record<string, unknown> = {}) {
    const id = await seedFile({ noteSetId, status: "done", withStages: true })
    const line = { text, height: 60, centerY: HEIGHT * at, centerX: 1000 }
    await connectTestDb()
      .update(stageRuns)
      .set({
        status: "done",
        result: { ocrText: text, lines: [line], rawLines: [line], pageHeight: HEIGHT, ...extra },
      })
      .where(and(eq(stageRuns.fileId, id), eq(stageRuns.stage, "extract")))
    return id
  }

  const setOf = async (fileId: string) =>
    (await connectTestDb().query.files.findFirst({ where: eq(files.id, fileId) }))?.noteSetId

  const request = (over: Partial<GatherRequest>): GatherRequest => ({
    fileId: "",
    texts: ["Mambo"],
    into: null,
    unsortedKey: null,
    sets: [],
    confirmed: false,
    ...over,
  })

  it("counts unsorted pages and each other set, by where the title stands", async () => {
    const mambo = await seedSet("Mambo")
    const open = await seedPage(mambo, "Mambo")
    const medley = await seedSet("West Side Story")
    const second = await seedPage(medley, "Mambo - 2", 0.95)
    await seedPage(medley, "Mambo", 0.5)
    const holder = await seedHolder()
    await seedPage(holder, "MAMBO")
    await seedPage(holder, "Mambolero")
    await seedPage(await seedNoteSet({ orgId: "other-org", title: "Mambo" }), "Mambo")

    const answer = await countGather(ORG, mambo, open, ["Mambo"])

    expect(answer).toMatchObject({ verdict: "ok", songs: 1, own: 1, unsorted: { count: 1 } })
    expect(answer.sets).toMatchObject([
      { title: "West Side Story", count: 1, blocked: null, pages: [{ id: second, version: expect.any(Number) }] },
    ])
  })

  it("finds catalog numbers in the middle of a page and order numbers up the edge", async () => {
    const holder = await seedHolder()
    const set = await seedSet("Goddess of Fire")
    const open = await seedPage(set, "Goddess of Fire")
    await seedPage(holder, "012-3564-00", 0.5)
    await seedPage(holder, "x", 0.5, { marginLines: [{ text: "Ordrenummer 00049457 Test Buyer", side: "left" }] })

    expect((await countGather(ORG, set, open, ["012-3564-00"])).unsorted.count).toBe(1)
    expect((await countGather(ORG, set, open, ["Ordrenummer 000049457"])).unsorted.count).toBe(1)
  })

  it("gives the lines a place, and never the buyer's name", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Mambo - 2", 0.05, {
      imageWidth: 2000,
      imageHeight: HEIGHT,
      marginLines: [
        { text: "Ordrenummer 000049457 Test Buyer", side: "left", centerY: 1500, height: 600 },
        { text: "buyer@example.com Lisens til 1", side: "left", centerY: 900, height: 600 },
      ],
    })
    const lines = await loadGatherLines(ORG, set, open, async () => null)
    expect(lines.map((l) => l.text)).toEqual(["Mambo", "Ordrenummer 000049457"])
    expect(lines[0].box.top).toBeCloseTo(0.04)
    expect(JSON.stringify(lines)).not.toMatch(/buyer/i)
  })

  it("names the sets that give no pages, with the reason", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Mambo")
    for (const [title, over] of [
      ["Reviewed", {}],
      ["Uploading", { externalIngestStatus: "running" as const }],
      ["Running", { pipelineStatus: "analyzing" as const }],
    ] as const) {
      const other = await seedSet(title, over)
      await seedPage(other, "Mambo")
      await seedPage(other, "Something else")
      // Every page has a verdict: a person has looked the set over.
      if (title === "Reviewed") {
        await connectTestDb().update(files).set({ pageApprovedAt: new Date() }).where(eq(files.noteSetId, other))
      }
    }
    const answer = await countGather(ORG, set, open, ["Mambo"])
    expect(new Map(answer.sets.map((s) => [s.title, s.blocked]))).toEqual(
      new Map([
        ["Reviewed", "reviewed"],
        ["Uploading", "uploading"],
        ["Running", "processing"],
      ]),
    )
    await seedPage(await seedSet("Fourth"), "Mambo")
    expect(await countGather(ORG, set, open, ["Mambo"])).toMatchObject({ verdict: "common", otherSets: 4, sets: [] })
  })

  it("does not take every page of a set", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Mambo")
    await seedPage(await seedSet("Whole"), "Mambo")
    expect((await countGather(ORG, set, open, ["Mambo"])).sets).toMatchObject([
      { title: "Whole", blocked: "whole-set", pages: [] },
    ])
  })

  it("leaves out pages a person moved out of the set or said do not belong", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Mambo")
    await seedPage(await seedHolder({ movedFromNoteSetId: set }), "Mambo")
    const said = await seedPage(await seedHolder(), "Mambo")
    await connectTestDb().insert(stagingSuggestionDismissals).values({ fileId: said, noteSetId: set, orgId: ORG })
    const other = await seedSet("Other")
    const moved = await seedPage(other, "Mambo")
    await seedPage(other, "Something else")
    await connectTestDb().insert(manualActions).values({
      id: "m1",
      orgId: ORG,
      noteSetId: set,
      action: "pages.move",
      fileIds: [moved],
      after: { targetId: other },
    })
    expect(await countGather(ORG, set, open, ["Mambo"])).toMatchObject({ unsorted: { count: 0 }, sets: [] })
  })

  it("moves the counted pages, and puts every one back", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Mambo")
    const other = await seedSet("Polar Express")
    const stray = await seedPage(other, "Mambo")
    const stays = await seedPage(other, "Polar Express")
    const holder = await seedHolder()
    const loose = await seedPage(holder, "Mambo")
    const copy = await seedPage(holder, "Mambo")
    await connectTestDb().update(files).set({ duplicateOfId: loose }).where(eq(files.id, copy))

    const answer = await countGather(ORG, set, open, ["Mambo"])
    const { result, moves } = await gatherPages(
      ORG,
      set,
      request({
        fileId: open,
        into: set,
        unsortedKey: answer.unsorted.key,
        sets: answer.sets.map((s) => ({ id: s.id, key: s.key })),
      }),
    )
    expect(result).toEqual({ ok: true, noteSetId: set, moved: 2, isNew: false })
    expect(moves).toEqual([
      { fromNoteSetId: null, fileIds: [loose] },
      { fromNoteSetId: other, fileIds: [stray] },
    ])
    for (const id of [stray, loose, copy]) expect(await setOf(id)).toBe(set)
    expect(await setOf(stays)).toBe(other)
    expect(rerunNoteSetPipeline.mock.calls).toEqual([[other, ORG]])

    // The analysis finds that a page of the set is a copy of a gathered one.
    await connectTestDb().update(files).set({ duplicateOfId: stray }).where(eq(files.id, open))

    await expect(undoGather(ORG, set, (await loadUndoableGather(ORG, set))?.id ?? "")).rejects.toThrow("ferdig behandlet")
    await connectTestDb().update(noteSets).set({ pipelineStatus: "done" }).where(eq(noteSets.id, set))
    const undoable = await loadUndoableGather(ORG, set)
    expect(undoable).toMatchObject({ moved: 3, unsorted: 2, from: [{ title: "Polar Express", count: 1 }] })
    await undoGather(ORG, set, undoable?.id ?? "")

    expect(await setOf(stray)).toBe(other)
    expect(await setOf(open)).toBe(set)
    const back = await connectTestDb().query.ingestBatches.findFirst({
      where: eq(ingestBatches.movedFromNoteSetId, set),
    })
    expect(await setOf(loose)).toBe(back?.stagingNoteSetId)
    expect(await setOf(copy)).toBe(back?.stagingNoteSetId)
    expect(await loadUndoableGather(ORG, set)).toBeNull()
    // A better line can be tried: the pages are found again.
    expect((await countGather(ORG, set, open, ["Mambo"])).unsorted.count).toBe(1)
    await expect(undoGather(ORG, set, undoable?.id ?? "")).rejects.toThrow("angres")
  })

  it("moves nothing when a page came in after the count", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Mambo")
    const holder = await seedHolder()
    const first = await seedPage(holder, "Mambo")
    const answer = await countGather(ORG, set, open, ["Mambo"])
    await seedPage(holder, "Mambo")

    const { result } = await gatherPages(
      ORG,
      set,
      request({ fileId: open, into: set, unsortedKey: answer.unsorted.key }),
    )
    expect(result).toMatchObject({ changed: { unsorted: { count: 2 } } })
    expect(await setOf(first)).toBe(holder)
  })

  it("asks once more before a large move, also when the browser did not", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Mambo")
    const holder = await seedHolder()
    for (let i = 0; i < 21; i++) await seedPage(holder, "Mambo")
    const { unsorted } = await countGather(ORG, set, open, ["Mambo"])
    const ask = request({ fileId: open, into: set, unsortedKey: unsorted.key })

    expect((await gatherPages(ORG, set, ask)).result).toEqual({ needsConfirmation: true })
    expect((await gatherPages(ORG, set, { ...ask, confirmed: true })).result).toMatchObject({ ok: true, moved: 21 })
  })

  it("refuses a generic text and a set that gives no pages", async () => {
    const set = await seedSet("Mambo")
    const open = await seedPage(set, "Trumpet 1")
    const holder = await seedHolder()
    await seedPage(holder, "Trumpet 1")
    const answer = await countGather(ORG, set, open, ["Trumpet 1"])
    expect(answer.verdict).toBe("weak")
    const { result } = await gatherPages(
      ORG,
      set,
      request({ fileId: open, texts: ["Trumpet 1"], into: set, unsortedKey: answer.unsorted.key }),
    )
    expect(result).toHaveProperty("changed")
  })

  it("makes a new set in the staging area, with the page on screen, and undoes it", async () => {
    const holder = await seedHolder()
    const open = await seedPage(holder, "Mambo", 0.5)
    const other = await seedPage(holder, "Mambo")
    const rest = await seedPage(holder, "Polar Express")
    const answer = await countGather(ORG, null, open, ["Mambo"])
    expect(answer.unsorted.count).toBe(2)

    const { result } = await gatherPages(ORG, null, request({ fileId: open, unsortedKey: answer.unsorted.key }))
    if (!("ok" in result)) throw new Error("not moved")
    expect(result.isNew).toBe(true)
    expect(await setOf(open)).toBe(result.noteSetId)
    expect(await setOf(other)).toBe(result.noteSetId)
    expect(await setOf(rest)).toBe(holder)

    await connectTestDb().update(noteSets).set({ pipelineStatus: "done" }).where(eq(noteSets.id, result.noteSetId))
    const gather = await loadUndoableGather(ORG, result.noteSetId)
    expect((await undoGather(ORG, result.noteSetId, gather?.id ?? "")).sourceDeleted).toBe(true)
    expect(await connectTestDb().select().from(pageGathers)).toEqual([])
  })

  it("offers a set that has the text in the staging area", async () => {
    const set = await seedSet("Mambo")
    await seedPage(set, "Mambo")
    const holder = await seedHolder()
    const open = await seedPage(holder, "Mambo")
    const refused = await seedPage(holder, "Mambo")
    await connectTestDb().insert(stagingSuggestionDismissals).values({ fileId: refused, noteSetId: set, orgId: ORG })

    const answer = await countGather(ORG, null, open, ["Mambo"])
    expect(answer).toMatchObject({ unsorted: { count: 2 }, sets: [{ id: set, count: 1 }] })
    const { result } = await gatherPages(
      ORG,
      null,
      request({ fileId: open, into: set, unsortedKey: answer.sets[0].key }),
    )
    expect(result).toMatchObject({ ok: true, noteSetId: set, moved: 1, isNew: false })
    expect(await setOf(refused)).toBe(holder)
  })
})
