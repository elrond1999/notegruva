import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq, inArray } from "drizzle-orm"
import { files, ingestBatches, noteSets, orgUsage, stagingSuggestionDismissals } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "./db.js"
import { createId } from "../lib/ids.js"

/**
 * What a page puts in the save queue (app/_components/save-queue.ts) is sent
 * again when no answer came, so each action must be fine to run twice: after
 * the first is done (its answer was lost), and while it still runs. The real
 * actions run here against a real database; what they start afterwards (the
 * analysis) is replaced, and counted.
 */
const ORG = "org-a"
const kickReadyCheck = vi.fn()
const rerunNoteSetPipeline = vi.fn<(id: string, orgId: string) => Promise<void>>()
vi.mock("@/lib/auth", () => ({ getOrgId: vi.fn(async () => ORG), getOrganizationName: vi.fn(async () => "Org") }))
vi.mock("@/lib/ingest-kick", () => ({ kickReadyCheck, kickProcessing: vi.fn() }))
vi.mock("@/lib/reprocess", () => ({ rerunNoteSetPipeline, resetForRerun: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => {}) }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth: vi.fn(async () => ({ user: { email: "member@band.test" } })),
}))

const set = await import("../app/notesett/[id]/actions.js")
const staging = await import("../app/filer/actions.js")

const FLUTE = { name: "flute", key: "C", voice: 1 }

/** The two ways a second one can come: after the first, or during it. */
const TWICE: Array<[string, <T>(run: () => Promise<T>) => Promise<[T, T]>]> = [
  ["after the first is done", async (run) => [await run(), await run()]],
  ["while the first still runs", (run) => Promise.all([run(), run()])],
]

describe.skipIf(!hasTestDb)("queued actions sent twice", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(disconnectTestDb)
  beforeEach(async () => {
    kickReadyCheck.mockReset()
    rerunNoteSetPipeline.mockReset()
    // As the real one: the source is in analysis from here on.
    rerunNoteSetPipeline.mockImplementation(async (id) => {
      await connectTestDb().update(noteSets).set({ pipelineStatus: "file_processing" }).where(eq(noteSets.id, id))
    })
    await resetDb()
  })

  const doneSet = (extra: Partial<typeof noteSets.$inferInsert> = {}) =>
    seedNoteSet({ orgId: ORG, pipelineStatus: "done", ...extra })
  const page = (noteSetId: string, sortOrder = 0) => seedFile({ noteSetId, status: "done", sortOrder })
  const row = async (id: string) => (await connectTestDb().select().from(files).where(eq(files.id, id)))[0]
  const setsOfOrg = () => connectTestDb().select().from(noteSets).where(eq(noteSets.orgId, ORG))
  const pagesOf = async (noteSetId: string) =>
    (await connectTestDb().select({ id: files.id }).from(files).where(eq(files.noteSetId, noteSetId))).map((r) => r.id)
  const setsCounted = async () =>
    (await connectTestDb().select().from(orgUsage).where(eq(orgUsage.orgId, ORG)))[0]?.noteSetsCreated ?? 0

  /** A batch with these many pages waiting in the staging area. */
  async function seedUnsorted(count: number) {
    const holder = await doneSet()
    const batchId = createId()
    await connectTestDb().insert(ingestBatches).values({
      id: batchId,
      orgId: ORG,
      channel: "upload",
      status: "grouped",
      quietAt: new Date(),
      stagingNoteSetId: holder,
      unsortedPages: count,
      outcome: [],
    })
    const pages: string[] = []
    for (let i = 0; i < count; i++) pages.push(await page(holder, i))
    return { holder, batchId, pages }
  }

  describe.each(TWICE)("%s", (_name, twice) => {
    it("moves pages to one new set", async () => {
      const source = await doneSet()
      const [stays, goes] = [await page(source), await page(source)]
      const id = createId()

      const answers = await twice(() => set.movePagesToNoteSet(source, [goes], { kind: "new", id }))

      expect(answers).toEqual([
        { targetId: id, moved: 1 },
        { targetId: id, moved: 1 },
      ])
      expect(await pagesOf(id)).toEqual([goes])
      expect(await pagesOf(source)).toEqual([stays])
      expect(await setsOfOrg()).toHaveLength(2)
      expect(await setsCounted()).toBe(1)
    })

    it("moves pages to a set that exists", async () => {
      const [source, target] = [await doneSet(), await doneSet()]
      const [, goes] = [await page(source), await page(source)]

      const answers = await twice(() =>
        set.movePagesToNoteSet(source, [goes], { kind: "existing", noteSetId: target }),
      )

      expect(answers.map((a) => a.targetId)).toEqual([target, target])
      expect(await pagesOf(target)).toEqual([goes])
    })

    it("moves pages to one pile in the staging area", async () => {
      const source = await doneSet()
      const [, goes] = [await page(source), await page(source)]
      const batchId = createId()

      const answers = await twice(() => set.movePagesToStaging(source, [goes], batchId))

      expect(answers).toEqual([{ moved: 1 }, { moved: 1 }])
      const batches = await connectTestDb().select().from(ingestBatches)
      expect(batches.map((b) => [b.id, b.unsortedPages])).toEqual([[batchId, 1]])
      expect(await pagesOf(batches[0].stagingNoteSetId)).toEqual([goes])
      expect(await setsOfOrg()).toHaveLength(2)
    })

    it("splits a set once", async () => {
      const source = await doneSet()
      const ids: string[] = []
      for (let i = 0; i < 6; i++) ids.push(await page(source, i))
      const piece = (fileIds: string[]) => ({ fileIds, titleGuess: "", confidence: 1 })
      await connectTestDb()
        .update(noteSets)
        .set({
          splitSuggestion: {
            pieces: [piece(ids.slice(0, 2)), piece(ids.slice(2, 5)), piece(ids.slice(5))],
            detectedAt: "2026-12-01",
          },
        })
        .where(eq(noteSets.id, source))
      const newIds = [createId(), createId()]

      const answers = await twice(() => set.applySplitSuggestion(source, newIds))

      const expected = [
        { targetId: newIds[0], moved: 2 },
        { targetId: newIds[1], moved: 1 },
      ]
      expect(answers).toEqual([expected, expected])
      expect((await pagesOf(source)).sort()).toEqual(ids.slice(2, 5).sort())
      expect(await setsOfOrg()).toHaveLength(3)
      expect(await setsCounted()).toBe(2)
    })

    it("places unsorted pages in one new set", async () => {
      const { batchId, pages } = await seedUnsorted(3)
      const id = createId()

      const answers = await twice(() => staging.placePages(pages.slice(0, 2), { kind: "new", id }))

      expect(answers).toEqual([{ noteSetId: id }, { noteSetId: id }])
      expect((await pagesOf(id)).sort()).toEqual(pages.slice(0, 2).sort())
      const [batch] = await connectTestDb().select().from(ingestBatches).where(eq(ingestBatches.id, batchId))
      expect(batch).toMatchObject({ unsortedPages: 1, outcome: [{ noteSetId: id, kind: "new" }] })
      expect(await setsCounted()).toBe(1)
    })

    it("takes a suggestion, also the last pages of a pile", async () => {
      const target = await doneSet()
      const { holder, pages } = await seedUnsorted(2)

      const answers = await twice(() => staging.acceptSuggestion(pages, target))

      expect(answers).toEqual([{ ok: true }, { ok: true }])
      expect((await pagesOf(target)).sort()).toEqual([...pages].sort())
      expect((await setsOfOrg()).map((s) => s.id)).not.toContain(holder)
    })

    it("says no to a suggestion once", async () => {
      const target = await doneSet()
      const { pages } = await seedUnsorted(1)
      await twice(() => staging.dismissSuggestion(pages, target))
      const rows = await connectTestDb()
        .select()
        .from(stagingSuggestionDismissals)
        .where(inArray(stagingSuggestionDismissals.fileId, pages))
      expect(rows).toHaveLength(1)
    })

    it("ignores unsorted pages, and marks them for a new scan", async () => {
      const { pages } = await seedUnsorted(2)
      await twice(() => staging.markPagesRescan([pages[0]], true))
      await twice(() => staging.ignorePages([pages[1]], true))
      expect((await row(pages[0])).rescanRequestedAt).not.toBeNull()
      expect((await row(pages[1])).ignoredAt).not.toBeNull()
      await twice(() => staging.ignorePages([pages[1]], false))
      expect((await row(pages[1])).ignoredAt).toBeNull()
    })

    it("gives a page a verdict, and a set another version of it", async () => {
      const noteSetId = await doneSet()
      const [used, other] = [await page(noteSetId), await page(noteSetId)]
      await connectTestDb()
        .update(files)
        .set({ assignedInstrument: FLUTE, pageCategory: "instrument" })
        .where(eq(files.id, used))
      await connectTestDb().update(files).set({ duplicateOfId: used }).where(eq(files.id, other))

      await twice(() => set.swapDuplicatePrimary(other, used))
      await twice(() => set.setPageVerdict(noteSetId, other, "approved"))

      expect(await row(other)).toMatchObject({ duplicateOfId: null, assignedInstrument: FLUTE })
      expect((await row(other)).pageApprovedAt).not.toBeNull()
      expect(await row(used)).toMatchObject({ duplicateOfId: other, pageApprovedAt: null })
    })

    it("puts a page on a voice, takes it off, and marks what kind of page it is", async () => {
      const noteSetId = await doneSet()
      const [a, b] = [await page(noteSetId), await page(noteSetId)]
      await twice(() => set.updateAssignedInstrument(a, FLUTE))
      expect(await row(a)).toMatchObject({ assignedInstrument: FLUTE, assignedInstrumentSource: "manual" })
      await twice(() => set.unassignVoicePage(a))
      expect((await row(a)).assignedInstrument).toBeNull()
      await twice(() => set.updatePageCategory(b, "overview"))
      expect((await row(b)).pageCategory).toBe("overview")
    })

    it("sets the cover, loosens a version, marks a rescan and saves the text", async () => {
      const noteSetId = await doneSet()
      const [a, b] = [await page(noteSetId), await page(noteSetId)]
      await connectTestDb().update(files).set({ duplicateOfId: a }).where(eq(files.id, b))
      await twice(() => set.updateCoverFile(noteSetId, a))
      await twice(() => set.unlinkDuplicate(b))
      await twice(() => set.markRescan(noteSetId, [b], true))
      await twice(() => set.updateNoteSetMetadata(noteSetId, { title: "Loch Lomond" }))
      const [stored] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, noteSetId))
      expect(stored).toMatchObject({ coverFileId: a, title: "Loch Lomond" })
      expect(await row(b)).toMatchObject({ duplicateOfId: null })
      expect((await row(b)).rescanRequestedAt).not.toBeNull()
    })

    it("makes, renames, merges and removes a voice", async () => {
      const noteSetId = await doneSet()
      const [a, b] = [await page(noteSetId), await page(noteSetId)]
      await set.updateAssignedInstrument(a, FLUTE)

      const made = await twice(() => set.createVoice(b, { name: "Fløyte 2" }))
      expect(made.map((m) => m.ok)).toEqual([true, true])
      const voice = (await row(b)).assignedInstrument as { name: string; key: string; voice: number }
      expect(voice).toMatchObject({ name: "flute", voice: 2 })
      const edited = { instrument: voice, pageVoices: [voice], detectedName: "Flute 2", overviewRaw: null }

      const renamed = await twice(() =>
        set.renameVoice(noteSetId, { ...edited, name: "Solofløyte" }),
      )
      expect(renamed[0]).toEqual(renamed[1])

      await twice(() =>
        set.mergeVoiceInto(noteSetId, {
          ...edited,
          fileIds: [b],
          target: FLUTE,
          targetName: "Fløyte 1",
        }),
      )
      expect(await row(b)).toMatchObject({ assignedInstrument: { name: "flute", voice: 1 } })

      await connectTestDb()
        .update(noteSets)
        .set({ expectedInstruments: [{ ...voice, source: "manual" }] })
        .where(eq(noteSets.id, noteSetId))
      await twice(() => set.removeVoice(noteSetId, voice))
      const [stored] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, noteSetId))
      expect(stored.expectedInstruments ?? []).toHaveLength(0)
    })
  })

  it("starts the source's analysis when the first one stopped before it", async () => {
    const source = await doneSet()
    const [, goes] = [await page(source), await page(source)]
    const id = createId()
    // The machine went away right after the pages moved.
    rerunNoteSetPipeline.mockRejectedValueOnce(new Error("stopped"))

    const answer = await set.movePagesToNoteSet(source, [goes], { kind: "new", id })

    expect(answer).toEqual({ targetId: id, moved: 1 })
    expect(rerunNoteSetPipeline).toHaveBeenCalledTimes(2)
  })

  it("leaves another org's set alone, whatever id the browser sends", async () => {
    const theirs = await seedNoteSet({ orgId: "org-b", pipelineStatus: "done" })
    const theirPage = await page(theirs)
    const source = await doneSet()
    const [, goes] = [await page(source), await page(source)]
    await expect(set.movePagesToNoteSet(source, [goes], { kind: "new", id: theirs })).rejects.toThrow()
    await expect(set.movePagesToNoteSet(source, [theirPage], { kind: "new", id: theirs })).rejects.toThrow()
    await expect(set.movePagesToNoteSet(source, [goes], { kind: "new", id: "../x" })).rejects.toThrow("Ugyldig id")
    expect(await pagesOf(theirs)).toEqual([theirPage])
    expect(await pagesOf(source)).toContain(goes)
  })
})
