import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { files, ingestBatches, noteSets } from "@/db/schema"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "@/test/db"

const kickReadyCheck = vi.fn()
const analyzeWhenStill = vi.fn<(ids: string[], orgId: string) => void>()
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill, kickReadyCheck, kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => undefined) }))

const { applySortPlan, parseSortPlan, sortPlanState } = await import("@/lib/sort-plan")
const { movePagesToStaging } = await import("@/lib/note-set-split")

const ORG = "org-a"
const ID = "aB3dE6gH9jK2mN5pQ8sT1"

describe("parseSortPlan", () => {
  it("refuses what is not a plan, and a plan that would stop half way", () => {
    const other = "bB3dE6gH9jK2mN5pQ8sT1"
    expect(parseSortPlan({ place: [{ to: "new", pages: [ID] }], merge: [] }).place).toEqual([{ to: "new", pages: [ID] }])
    for (const bad of [
      null,
      { place: [] },
      { place: [{ to: "new", pages: [] }], merge: [] },
      { place: [{ to: "x' or 1=1", pages: [ID] }], merge: [] },
      { place: [{ to: "new", pages: [ID] }, { to: other, pages: [ID] }], merge: [] },
      { place: [{ to: "new", pages: [ID] }], merge: [], ignore: [other] },
      { place: [], merge: [], titles: [{ page: ID, title: "A", arranger: "Ann Hansen" }] },
      { place: [{ from: [other], to: "new", pages: [ID] }], merge: [{ from: other, into: ID }] },
    ])
      expect(() => parseSortPlan(bad)).toThrow(/Bad plan/)
  })
})

describe.skipIf(!hasTestDb)("applying a sort plan", () => {
  beforeAll(() => void connectTestDb())
  afterAll(async () => disconnectTestDb())
  beforeEach(async () => {
    kickReadyCheck.mockReset()
    analyzeWhenStill.mockReset()
    await resetDb()
  })

  const seedSet = async (title: string, pages: number, extra: Partial<typeof noteSets.$inferInsert> = {}) => {
    const id = await seedNoteSet({ orgId: ORG, title, pipelineStatus: "done", ...extra })
    const ids: string[] = []
    for (let i = 0; i < pages; i++) ids.push(await seedFile({ noteSetId: id, status: "done", sortOrder: i, withStages: true }))
    return { id, pages: ids }
  }
  const setOf = async (page: string) =>
    (await connectTestDb().select({ id: files.noteSetId }).from(files).where(eq(files.id, page)))[0]?.id

  it("moves pages from one set to several, places an unsorted page, merges, and does nothing the second time", async () => {
    const db = connectTestDb()
    const [mixed, a, b, part] = [await seedSet("Mixed", 5), await seedSet("A", 1), await seedSet("B", 1), await seedSet("Part of B", 2)]
    await movePagesToStaging(ORG, a.id, [await seedFile({ noteSetId: a.id, status: "done" })], { start: false })
    const [holder] = await db.select().from(ingestBatches)
    const [loose] = await db.select().from(files).where(eq(files.noteSetId, holder.stagingNoteSetId ?? ""))
    await db.update(noteSets).set({ pipelineStatus: "done" })
    const plan = parseSortPlan({
      place: [
        { from: [mixed.id], to: a.id, pages: [mixed.pages[0], mixed.pages[1]] },
        { from: [mixed.id], to: "new", pages: [mixed.pages[2]] },
        { to: b.id, pages: [loose.id] },
      ],
      merge: [{ from: part.id, into: b.id }],
      titles: [{ page: mixed.pages[2], title: "Its own song", arranger: ["Ann Hansen"] }],
    })
    const state = await sortPlanState(ORG, plan)
    expect(state.refused).toEqual([])
    await applySortPlan(ORG, state, () => undefined)

    expect(await Promise.all(mixed.pages.map(setOf))).toEqual([a.id, a.id, expect.any(String), mixed.id, mixed.id])
    expect(new Set([mixed.id, a.id, b.id]).has((await setOf(mixed.pages[2])) ?? "")).toBe(false)
    expect(await setOf(loose.id)).toBe(b.id)
    expect(await setOf(part.pages[1])).toBe(b.id)
    expect(await db.select().from(noteSets).where(eq(noteSets.id, part.id))).toEqual([])
    // The set pages left is reset for the sweep, and never started from here.
    const [left] = await db.select().from(noteSets).where(eq(noteSets.id, mixed.id))
    expect(left.pipelineStatus).toBe("file_processing")
    expect(kickReadyCheck.mock.calls.map(([id]) => id)).not.toContain(mixed.id)
    expect(analyzeWhenStill).not.toHaveBeenCalled()

    // The new set is not analyzed yet, so its title waits.
    expect(await sortPlanState(ORG, plan)).toMatchObject({ retitle: [], titlesWaiting: 1 })
    await db.update(noteSets).set({ pipelineStatus: "done" })
    await applySortPlan(ORG, await sortPlanState(ORG, plan), () => undefined)
    const [own] = await db.select().from(noteSets).where(eq(noteSets.id, (await setOf(mixed.pages[2])) ?? ""))
    // As if typed, so the next analysis keeps both.
    expect(own).toMatchObject({ title: "Its own song", arranger: ["Ann Hansen"], typedFields: ["title", "arranger"] })

    const again = await sortPlanState(ORG, plan)
    expect(again).toMatchObject({ takeOut: [], putIn: [], merge: [], retitle: [], titlesWaiting: 0, refused: [], pagesDone: 4, mergesDone: 1 })
  })

  it("sets a placed page aside, also when an earlier run stopped right before that", async () => {
    const db = connectTestDb()
    const [sheets, song] = [await seedSet("Series info", 2), await seedSet("Song", 1)]
    const place = [{ from: [sheets.id], to: song.id, pages: sheets.pages }]
    const ignoredIn = async () =>
      (await db.select().from(files).where(eq(files.noteSetId, song.id))).filter((f) => f.ignoredAt && f.ignoredSource === "manual").map((f) => f.id)
    await applySortPlan(ORG, await sortPlanState(ORG, parseSortPlan({ place, merge: [], ignore: [sheets.pages[0]] })), () => undefined)
    expect(await ignoredIn()).toEqual([sheets.pages[0]])

    const plan = parseSortPlan({ place, merge: [], ignore: sheets.pages })
    expect((await sortPlanState(ORG, plan)).refused).toHaveLength(1)
    await db.update(noteSets).set({ pipelineStatus: "done" })
    await applySortPlan(ORG, await sortPlanState(ORG, plan), () => undefined)
    expect((await ignoredIn()).sort()).toEqual([...sheets.pages].sort())
    // Analyzed with the page before, so it must be analyzed again.
    const [after] = await db.select().from(noteSets).where(eq(noteSets.id, song.id))
    expect(after.pipelineStatus).toBe("file_processing")
    expect(await sortPlanState(ORG, plan)).toMatchObject({ ignore: [], putIn: [], refused: [], pagesDone: 2 })
  })

  it("puts a page hidden behind another page of its part back on the voice, once the set is analyzed", async () => {
    const db = connectTestDb()
    const set = await seedSet("Marum", 3, { pipelineStatus: "analyzing" })
    const [front, back] = set.pages
    const voice = { name: "xylophone", key: "", voice: 1 }
    await db.update(files).set({ assignedInstrument: { ...voice, pageIndex: 2 }, pageCategory: "instrument" }).where(eq(files.id, back))
    await db.update(files).set({ duplicateOfId: back }).where(eq(files.id, front))
    const plan = parseSortPlan({ place: [], merge: [], voices: [{ page: front, like: back }] })
    expect(await sortPlanState(ORG, plan)).toMatchObject({ revoice: [], voicesWaiting: 1, refused: [] })

    await db.update(noteSets).set({ pipelineStatus: "done" })
    await applySortPlan(ORG, await sortPlanState(ORG, plan), () => undefined)
    const [shown] = await db.select().from(files).where(eq(files.id, front))
    expect(shown).toMatchObject({ duplicateOfId: null, assignedInstrument: voice, assignedInstrumentSource: "manual", pageCategory: "instrument" })
    expect(shown.assignedInstrument).not.toHaveProperty("pageIndex")
    expect(await sortPlanState(ORG, plan)).toMatchObject({ revoice: [], voicesWaiting: 0, refused: [] })
    const second = parseSortPlan({ place: [], merge: [], voices: [{ page: front, like: back, voice: 2 }] })
    expect((await sortPlanState(ORG, second)).revoice).toMatchObject([{ page: front, instrument: { ...voice, voice: 2 }, hidden: false }])

    const none = parseSortPlan({ place: [], merge: [], voices: [{ page: front, like: set.pages[2] }] })
    expect((await sortPlanState(ORG, none)).refused).toHaveLength(1)
    await db.update(noteSets).set({ externalIngestStatus: "queued" })
    await db.update(files).set({ duplicateOfId: back }).where(eq(files.id, front))
    expect((await sortPlanState(ORG, plan)).refused).toHaveLength(1)
  })

  it("refuses sets held by a sync, busy sets and another org's pages, before writing", async () => {
    const sending = await seedSet("Sending", 1, { externalIngestStatus: "running" })
    const synced = await seedSet("Synced", 1, { externalIngestStatus: "queued" })
    const busy = await seedSet("Busy", 2, { pipelineStatus: "file_processing" })
    const foreign = await seedSet("Foreign", 1, { orgId: "org-b" })
    const source = await seedSet("Source", 3)
    const state = await sortPlanState(
      ORG,
      parseSortPlan({
        place: [
          { from: [source.id], to: sending.id, pages: [source.pages[0]] },
          { from: [source.id], to: synced.id, pages: [source.pages[1]] },
          { from: [busy.id], to: "new", pages: [busy.pages[0]] },
          { to: "new", pages: foreign.pages },
        ],
        merge: [],
      }),
    )
    expect(state.refused).toHaveLength(4)
    await expect(applySortPlan(ORG, state, () => undefined)).rejects.toThrow(/refused/)
    expect(await setOf(source.pages[0])).toBe(source.id)
  })
})
