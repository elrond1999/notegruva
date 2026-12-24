import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, ingestBatchDocuments, ingestBatches, noteSets, stageRuns } from "../db/schema.js"
import { createId } from "./ids.js"

// Placing pages re-arms the target's ready-check through the kick module,
// which would start real pipeline work; grouping itself never kicks.
const kickReadyCheck = vi.fn()
// Moving pages out of a set has the source analyzed again.
const analyzeWhenStill = vi.fn<(ids: string[], orgId: string) => void>()
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill, kickReadyCheck, kickProcessing: vi.fn() }))
// The demo-plan check reads the org's plan from WorkOS.
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => undefined) }))

const { groupBatch, placeStagingPages, placeUnsortedPages } = await import("./ingest-grouping.js")
const { movePagesToStaging, moveNoteSetToStaging } = await import("./note-set-split.js")
const { loadStagingArea, countUnsortedPages } = await import("./staging-area.js")

const ORG = "org-a"

/** One OCR line near the top of a 1000px page. */
function line(text: string, height: number, centerY: number) {
  return { text, height, centerY, centerX: 500 }
}

/** What the extract stage stores for a page: the lines the parser reads. */
type PageLines = ReturnType<typeof line>[]

/** A part page with no printed title: its largest line is a dynamic. */
const UNTITLED: PageLines = [line("mp", 30, 120), line("Trumpet in Bb", 20, 60)]
const CREDITED_COVER: PageLines = [line("Loch Lomond", 80, 150), line("Arr. Ralph Ford", 24, 260)]
const TITLED_PART: PageLines = [line("Loch Lomond", 40, 90), line("Trumpet in Bb", 20, 50)]
/** A part page of another song. */
const OTHER_PART: PageLines = [line("Amazing Grace", 40, 90), line("Trumpet in Bb", 20, 50)]
/** The publisher's catalog number, printed at the foot of every page of a piece. */
const CATALOG = line("BDM00030", 12, 985)

interface Seeded {
  batchId: string
  stagingId: string
  documentIds: string[]
}

/**
 * A closed batch whose files have all been through Phase 1: one document per
 * entry of `docs`, each with one page per entry of its list, with the OCR
 * lines given.
 */
async function seedClosedBatch(docs: PageLines[][], channel: "sftp" | "upload" | "email" = "sftp"): Promise<Seeded> {
  const db = connectTestDb()
  const batchId = createId()
  const stagingId = await seedNoteSet({ orgId: ORG, title: "Skanning fra skriveren", ingestBatchId: batchId })
  await db.insert(ingestBatches).values({
    id: batchId,
    orgId: ORG,
    channel,
    status: "closed",
    quietAt: new Date(),
    stagingNoteSetId: stagingId,
    closedAt: new Date(),
  })
  const documentIds: string[] = []
  let sortOrder = 1
  for (const pages of docs) {
    const documentId = createId()
    documentIds.push(documentId)
    await db.insert(ingestBatchDocuments).values({
      id: documentId,
      batchId,
      name: `${documentId}.pdf`,
      size: 1,
      sortStart: sortOrder,
    })
    for (const lines of pages) {
      const fileId = await seedFile({ noteSetId: stagingId, status: "done", sortOrder })
      await db.update(files).set({ batchDocumentId: documentId }).where(eq(files.id, fileId))
      await db.insert(stageRuns).values({
        id: createId(),
        stage: "extract",
        fileId,
        noteSetId: stagingId,
        status: "done",
        result: { ocrText: lines.map((l) => l.text).join("\n"), lines, rawLines: lines, pageHeight: 1000 },
      })
      sortOrder += 100
    }
  }
  return { batchId, stagingId, documentIds }
}

async function batchRow(batchId: string) {
  const db = connectTestDb()
  const row = await db.query.ingestBatches.findFirst({ where: eq(ingestBatches.id, batchId) })
  if (!row) throw new Error("batch gone")
  return row
}

async function pagesIn(noteSetId: string): Promise<number> {
  const db = connectTestDb()
  return (await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, noteSetId))).length
}

async function setExists(noteSetId: string): Promise<boolean> {
  const db = connectTestDb()
  return (await db.query.noteSets.findFirst({ where: eq(noteSets.id, noteSetId) })) !== undefined
}

describe.skipIf(!hasTestDb)("groupBatch: unsorted pages", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    kickReadyCheck.mockReset()
    await resetDb()
  })

  it("keeps pages with no readable title in the staging set instead of making a set", async () => {
    const a = await seedClosedBatch([[UNTITLED], [UNTITLED, UNTITLED]])
    await expect(groupBatch(a.batchId, ORG)).resolves.toEqual([])
    const batch = await batchRow(a.batchId)
    expect(batch.status).toBe("grouped")
    expect(batch.unsortedPages).toBe(3)
    expect(batch.outcome).toEqual([])
    expect(await setExists(a.stagingId)).toBe(true)
    expect(await pagesIn(a.stagingId)).toBe(3)
    const staging = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, a.stagingId) })
    expect(staging?.reviewReason).toBeNull()
    expect(staging?.uploadingUntil).toBeNull()
  })

  it("does not put an earlier batch's unsorted pages in the next batch's song without evidence", async () => {
    const a = await seedClosedBatch([[UNTITLED, UNTITLED]])
    await groupBatch(a.batchId, ORG)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(2)

    // A cover arrives in a later scan job. Nothing on the earlier pages says
    // they belong to it: being scanned before it is not enough.
    const b = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    const setIds = await groupBatch(b.batchId, ORG)
    expect(setIds).toEqual([b.stagingId])
    expect(await pagesIn(b.stagingId)).toBe(2)
    expect((await batchRow(b.batchId)).outcome).toEqual([{ noteSetId: b.stagingId, kind: "new" }])
    expect((await batchRow(b.batchId)).unsortedPages).toBe(0)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(2)
    expect(await pagesIn(a.stagingId)).toBe(2)
  })

  it("puts an earlier unsorted page in the next batch's song when it reads the same title", async () => {
    const a = await seedClosedBatch([[TITLED_PART, UNTITLED]])
    await groupBatch(a.batchId, ORG)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(2)

    const b = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    const setIds = await groupBatch(b.batchId, ORG)
    expect(setIds).toHaveLength(1)
    const [setId] = setIds ?? []
    expect(await pagesIn(setId)).toBe(3)
    expect((await batchRow(b.batchId)).outcome).toEqual([{ noteSetId: setId, kind: "new" }])
    // The untitled page that sat next to it stays where it is.
    expect((await batchRow(a.batchId)).unsortedPages).toBe(1)
    expect(await pagesIn(a.stagingId)).toBe(1)
    // Every page still knows its uploaded file, so the files view can show
    // where batch A's page went.
    const moved = await connectTestDb().select({ doc: files.batchDocumentId }).from(files).where(eq(files.noteSetId, setId))
    expect(moved.map((m) => m.doc).sort()).toEqual([a.documentIds[0], b.documentIds[0], b.documentIds[0]].sort())
  })

  it("puts an earlier unsorted page in the next batch's song when it has the same catalog number", async () => {
    const a = await seedClosedBatch([[[...UNTITLED, CATALOG]]])
    await groupBatch(a.batchId, ORG)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(1)

    const b = await seedClosedBatch([[[...CREDITED_COVER, CATALOG], [...TITLED_PART, CATALOG]]])
    const setIds = await groupBatch(b.batchId, ORG)
    expect(setIds).toHaveLength(1)
    const [setId] = setIds ?? []
    expect(await pagesIn(setId)).toBe(3)
    expect((await batchRow(b.batchId)).unsortedPages).toBe(0)
    // The earlier holder is empty now and gone.
    expect((await batchRow(a.batchId)).unsortedPages).toBe(0)
    expect(await setExists(a.stagingId)).toBe(false)
  })

  it("leaves pages a later batch still cannot name where they are", async () => {
    const a = await seedClosedBatch([[UNTITLED]])
    await groupBatch(a.batchId, ORG)
    const b = await seedClosedBatch([[UNTITLED, UNTITLED]])
    await expect(groupBatch(b.batchId, ORG)).resolves.toEqual([])
    expect((await batchRow(a.batchId)).unsortedPages).toBe(1)
    expect((await batchRow(b.batchId)).unsortedPages).toBe(2)
    expect(await setExists(a.stagingId)).toBe(true)
    expect(await setExists(b.stagingId)).toBe(true)
  })

  it("lets a person place one file's pages, then the rest", async () => {
    const a = await seedClosedBatch([[UNTITLED], [UNTITLED, UNTITLED]])
    await groupBatch(a.batchId, ORG)

    const first = await placeUnsortedPages(ORG, a.batchId, {
      documentId: a.documentIds[0],
      target: { kind: "new" },
    })
    expect(first.moved).toBe(1)
    expect(await pagesIn(first.noteSetId)).toBe(1)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(2)
    expect((await batchRow(a.batchId)).outcome).toEqual([{ noteSetId: first.noteSetId, kind: "new" }])
    expect(kickReadyCheck).toHaveBeenCalledWith(first.noteSetId, ORG)
    // The staging set still holds the other file's pages.
    expect(await setExists(a.stagingId)).toBe(true)

    const existing = await seedNoteSet({ orgId: ORG, title: "Amazing Grace", pipelineStatus: "done" })
    const rest = await placeUnsortedPages(ORG, a.batchId, { target: { kind: "existing", noteSetId: existing } })
    expect(rest).toEqual({ noteSetId: existing, moved: 2 })
    expect(await pagesIn(existing)).toBe(2)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(0)
    expect((await batchRow(a.batchId)).outcome).toEqual([
      { noteSetId: first.noteSetId, kind: "new" },
      { noteSetId: existing, kind: "added" },
    ])
    expect(await setExists(a.stagingId)).toBe(false)
  })

  it("refuses to place pages into a holder or a set of another org", async () => {
    const a = await seedClosedBatch([[UNTITLED]])
    await groupBatch(a.batchId, ORG)
    const b = await seedClosedBatch([[UNTITLED]])
    await groupBatch(b.batchId, ORG)
    await expect(
      placeUnsortedPages(ORG, a.batchId, { target: { kind: "existing", noteSetId: b.stagingId } }),
    ).rejects.toThrow("Fant ikke notesettet")
    const foreign = await seedNoteSet({ orgId: "org-b", title: "Theirs" })
    await expect(
      placeUnsortedPages(ORG, a.batchId, { target: { kind: "existing", noteSetId: foreign } }),
    ).rejects.toThrow("Fant ikke notesettet")
    expect((await batchRow(a.batchId)).unsortedPages).toBe(1)
  })
})

describe.skipIf(!hasTestDb)("groupBatch: a set the Styreportalen sync holds", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    kickReadyCheck.mockReset()
    await resetDb()
  })

  it("adds printer scans to a matching set that is not uploading", async () => {
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
    const a = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    await expect(groupBatch(a.batchId, ORG)).resolves.toEqual([existing])
    expect(await pagesIn(existing)).toBe(2)
    expect((await batchRow(a.batchId)).outcome).toEqual([{ noteSetId: existing, kind: "added" }])
  })

  it("adds printer scans to the one set with the same title when its arranger is unknown", async () => {
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", pipelineStatus: "done" })
    const a = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    await expect(groupBatch(a.batchId, ORG)).resolves.toEqual([existing])
    expect(await pagesIn(existing)).toBe(2)
  })

  it("asks about printer scans when two sets have the same title", async () => {
    const one = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", pipelineStatus: "done" })
    const two = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", pipelineStatus: "done" })
    const a = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    const [setId] = (await groupBatch(a.batchId, ORG)) ?? []
    expect(await pagesIn(setId)).toBe(2)
    const row = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, setId) })
    expect(row?.reviewReason).toBe("ambiguous")
    expect(row?.reviewCandidates).toHaveLength(2)
    expect(row?.reviewCandidates).toEqual(expect.arrayContaining([one, two]))
  })

  it("places only the page a weak title speaks for in a printer scan, and leaves its neighbours loose", async () => {
    const WEAK: PageLines = [line("Loch Lomond", 30, 120), line("Trumpet in Bb", 20, 60), line("Arr. Ralph Ford", 16, 150)]
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
    const a = await seedClosedBatch([[UNTITLED, WEAK, UNTITLED]])
    await groupBatch(a.batchId, ORG)
    expect(await pagesIn(existing)).toBe(1)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(2)
  })

  it("asks about a drop's unsorted pages also when a printer scan is what names them", async () => {
    // A dropped part page nothing else confirms: it stays unsorted.
    const a = await seedClosedBatch([[TITLED_PART]], "upload")
    await groupBatch(a.batchId, ORG)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(1)
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
    // The printer then scans the cover: the group holds a person's page, so it asks.
    const b = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    const [setId] = (await groupBatch(b.batchId, ORG)) ?? []
    expect(await pagesIn(existing)).toBe(0)
    expect(await pagesIn(setId)).toBe(3)
    const row = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, setId) })
    expect(row?.reviewCandidates).toEqual([existing])
  })

  it("asks before adding a drop or an email to a matching set, even with the same arranger", async () => {
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
    const a = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]], "upload")
    const [setId] = (await groupBatch(a.batchId, ORG)) ?? []
    expect(await pagesIn(existing)).toBe(0)
    expect(await pagesIn(setId)).toBe(2)
    const row = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, setId) })
    expect(row?.reviewReason).toBe("similar")
    expect(row?.reviewCandidates).toEqual([existing])
    expect((await batchRow(a.batchId)).outcome).toEqual([{ noteSetId: setId, kind: "review" }])
  })

  it("puts pages for an uploading set in a set of their own, for review next to it", async () => {
    for (const status of ["queued", "running"] as const) {
      await resetDb()
      const existing = await seedNoteSet({
        orgId: ORG,
        title: "Loch Lomond",
        arranger: ["Ralph Ford"],
        pipelineStatus: "done",
        externalIngestStatus: status,
      })
      const a = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
      const setIds = await groupBatch(a.batchId, ORG)
      expect(await pagesIn(existing)).toBe(0)
      expect(setIds).toHaveLength(1)
      const [setId] = setIds ?? []
      expect(setId).not.toBe(existing)
      expect(await pagesIn(setId)).toBe(2)
      const row = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, setId) })
      expect(row?.reviewReason).toBe("similar")
      expect(row?.reviewCandidates).toEqual([existing])
    }
  })

  it("keeps a drop's pages with only a weak title unsorted rather than adding them to the set it names", async () => {
    const WEAK: PageLines = [line("Loch Lomond", 30, 120), line("Trumpet in Bb", 20, 60), line("Arr. Ralph Ford", 16, 150)]
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", arranger: ["Ralph Ford"], pipelineStatus: "done" })
    const a = await seedClosedBatch([[UNTITLED, WEAK, UNTITLED]], "upload")
    await groupBatch(a.batchId, ORG)
    expect(await pagesIn(existing)).toBe(0)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(3)
  })

  it("asks before adding an emailed scan to a set whose arranger is unknown", async () => {
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", pipelineStatus: "done" })
    const a = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]], "email")
    const [setId] = (await groupBatch(a.batchId, ORG)) ?? []
    expect(await pagesIn(existing)).toBe(0)
    expect(await pagesIn(setId)).toBe(2)
    const row = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, setId) })
    expect(row?.reviewReason).toBe("similar")
    expect(row?.reviewCandidates).toEqual([existing])
  })

  it("makes a set of its own for another arrangement of the same title", async () => {
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", arranger: ["Frank Ticheli"], pipelineStatus: "done" })
    const a = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    const [setId] = (await groupBatch(a.batchId, ORG)) ?? []
    expect(await pagesIn(existing)).toBe(0)
    expect(await pagesIn(setId)).toBe(2)
    const row = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, setId) })
    expect(row?.reviewReason).toBeNull()
  })

  it("refuses to place unsorted pages into an uploading set", async () => {
    const a = await seedClosedBatch([[UNTITLED]])
    await groupBatch(a.batchId, ORG)
    const existing = await seedNoteSet({ orgId: ORG, title: "Amazing Grace", pipelineStatus: "done", externalIngestStatus: "running" })
    await expect(
      placeUnsortedPages(ORG, a.batchId, { target: { kind: "existing", noteSetId: existing } }),
    ).rejects.toThrow(/lastes opp til Styreportalen/)
    expect(await pagesIn(existing)).toBe(0)
    expect((await batchRow(a.batchId)).unsortedPages).toBe(1)
  })
})

/** A finished note set whose pages carry the OCR lines given. */
async function seedSetWithPages(title: string, pages: PageLines[]): Promise<{ setId: string; fileIds: string[] }> {
  const db = connectTestDb()
  const setId = await seedNoteSet({ orgId: ORG, title, arranger: ["Ralph Ford"], pipelineStatus: "done" })
  const fileIds: string[] = []
  let sortOrder = 1
  for (const lines of pages) {
    const fileId = await seedFile({ noteSetId: setId, status: "done", sortOrder })
    await db.insert(stageRuns).values({
      id: createId(),
      stage: "extract",
      fileId,
      noteSetId: setId,
      status: "done",
      result: { ocrText: lines.map((l) => l.text).join("\n"), lines, rawLines: lines, pageHeight: 1000 },
    })
    fileIds.push(fileId)
    sortOrder += 100
  }
  return { setId, fileIds }
}

describe.skipIf(!hasTestDb)("the staging area", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    kickReadyCheck.mockReset()
    analyzeWhenStill.mockReset()
    await resetDb()
  })

  const WEAK: PageLines = [line("Loch Lomond", 30, 120), line("Trumpet in Bb", 20, 60), line("Arr. Ralph Ford", 16, 150)]

  it("holds pages a person moved out of a set, and re-analyzes the set", async () => {
    const { setId, fileIds } = await seedSetWithPages("Loch Lomond", [WEAK, WEAK, UNTITLED])
    const { batchId, moved } = await movePagesToStaging(ORG, setId, [fileIds[2]])
    expect(moved).toBe(1)
    expect(await pagesIn(setId)).toBe(2)
    expect(analyzeWhenStill).toHaveBeenCalledExactlyOnceWith([setId], ORG)
    const batch = await batchRow(batchId)
    expect(batch).toMatchObject({ channel: "moved", status: "grouped", unsortedPages: 1, movedFromNoteSetId: setId })
    expect(await pagesIn(batch.stagingNoteSetId)).toBe(1)
    expect(kickReadyCheck).not.toHaveBeenCalled()

    const area = await loadStagingArea(ORG)
    expect(area.sections).toHaveLength(1)
    expect(area.sections[0]).toMatchObject({ label: "Flyttet fra «Loch Lomond»", movedFrom: { id: setId } })
    expect(area.sections[0].pages.map((p) => p.id)).toEqual([fileIds[2]])
    expect(await countUnsortedPages(ORG)).toBe(1)
  })

  it("deletes the set when every page moves to the staging area", async () => {
    const { setId, fileIds } = await seedSetWithPages("Loch Lomond", [WEAK, WEAK, UNTITLED])
    const { batchId, moved, sourceDeleted } = await movePagesToStaging(ORG, setId, fileIds)
    expect({ moved, sourceDeleted }).toEqual({ moved: 3, sourceDeleted: true })
    expect(await setExists(setId)).toBe(false)
    expect(analyzeWhenStill).not.toHaveBeenCalled()
    const batch = await batchRow(batchId)
    expect(await pagesIn(batch.stagingNoteSetId)).toBe(3)

    const area = await loadStagingArea(ORG)
    expect(area.sections[0]).toMatchObject({ label: "Flyttet fra «Loch Lomond»", movedFrom: null })
    expect(await countUnsortedPages(ORG)).toBe(3)
  })

  it("moves a whole set to the staging area from its menu", async () => {
    const { setId } = await seedSetWithPages("Loch Lomond", [WEAK, UNTITLED])
    const { batchId, moved } = await moveNoteSetToStaging(ORG, setId)
    expect(moved).toBe(2)
    expect(await setExists(setId)).toBe(false)
    expect(await pagesIn((await batchRow(batchId)).stagingNoteSetId)).toBe(2)
    expect(await countUnsortedPages(ORG)).toBe(2)
  })

  it("never sorts moved pages back into the set they came out of", async () => {
    const { setId, fileIds } = await seedSetWithPages("Loch Lomond", [WEAK, WEAK, WEAK])
    await movePagesToStaging(ORG, setId, [fileIds[0]])
    // The next scan has nothing that names the page: grouping would match
    // its weak "Loch Lomond" to the set, but a person said it is not there.
    const b = await seedClosedBatch([[UNTITLED]])
    await groupBatch(b.batchId, ORG)
    expect(await pagesIn(setId)).toBe(2)
    expect(await countUnsortedPages(ORG)).toBe(2)
  })

  it("leaves pages a person moved alone when a printer scan of another song is sorted", async () => {
    // Production, 2026-11-02: four pages moved to the staging area three days
    // before became a set of their own when another song was scanned, one of
    // them the instrument list of a different piece.
    const INSTRUMENT_LIST: PageLines = [
      line("1 - Conductor's Score", 30, 100),
      line("2 - Bb Tenor Saxophone", 30, 140),
      line("3 - 1st Bb Trumpet", 30, 180),
    ]
    const { setId, fileIds } = await seedSetWithPages("Julekonsert", [WEAK, UNTITLED, UNTITLED, OTHER_PART, INSTRUMENT_LIST])
    const moved = await movePagesToStaging(ORG, setId, fileIds.slice(1))
    const before = (await connectTestDb().select({ id: noteSets.id }).from(noteSets)).length

    const b = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    await expect(groupBatch(b.batchId, ORG)).resolves.toEqual([b.stagingId])
    expect(await pagesIn(b.stagingId)).toBe(2)
    const movedBatch = await batchRow(moved.batchId)
    expect(movedBatch.unsortedPages).toBe(4)
    expect(await pagesIn(movedBatch.stagingNoteSetId)).toBe(4)
    // The scan's own staging set became its set: no set was made besides it.
    expect((await connectTestDb().select({ id: noteSets.id }).from(noteSets)).length).toBe(before + 1)
  })

  it("makes a set of moved pages that agree on a title, and leaves the untitled one with them loose", async () => {
    const { setId, fileIds } = await seedSetWithPages("Julekonsert", [WEAK, OTHER_PART, OTHER_PART, UNTITLED, OTHER_PART])
    const moved = await movePagesToStaging(ORG, setId, fileIds.slice(1))

    const b = await seedClosedBatch([[CREDITED_COVER, TITLED_PART]])
    const setIds = (await groupBatch(b.batchId, ORG)) ?? []
    expect(setIds).toHaveLength(2)
    expect(setIds[0]).toBe(b.stagingId)
    expect(await pagesIn(b.stagingId)).toBe(2)
    const agreed = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, setIds[1]) })
    expect(agreed).toMatchObject({ ingestTitle: "amazing grace", reviewReason: null })
    expect(await pagesIn(setIds[1])).toBe(3)
    // The untitled page sat between them, which is no evidence: it stays.
    const movedBatch = await batchRow(moved.batchId)
    expect(movedBatch.unsortedPages).toBe(1)
    const [left] = await connectTestDb().select({ id: files.id }).from(files).where(eq(files.noteSetId, movedBatch.stagingNoteSetId))
    expect(left.id).toBe(fileIds[3])
  })

  it("places a pick from several holders into one set and drops the emptied holders", async () => {
    const a = await seedClosedBatch([[UNTITLED, UNTITLED]])
    await groupBatch(a.batchId, ORG)
    const { setId, fileIds } = await seedSetWithPages("Loch Lomond", [WEAK, UNTITLED])
    const moved = await movePagesToStaging(ORG, setId, [fileIds[1]])
    const target = await seedNoteSet({ orgId: ORG, title: "Amazing Grace", pipelineStatus: "done" })

    const area = await loadStagingArea(ORG)
    const pick = [area.sections[0].pages[0].id, fileIds[1]]
    await expect(placeStagingPages(ORG, pick, { kind: "existing", noteSetId: target })).resolves.toEqual({
      noteSetId: target,
      moved: 2,
    })
    expect(await pagesIn(target)).toBe(2)
    expect(kickReadyCheck).toHaveBeenCalledWith(target, ORG)
    const targetRow = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, target) })
    expect(targetRow?.pipelineStatus).toBe("file_processing")
    // Batch A keeps its other page; the moved batch is empty and its holder gone.
    expect((await batchRow(a.batchId)).unsortedPages).toBe(1)
    expect((await batchRow(a.batchId)).outcome).toEqual([{ noteSetId: target, kind: "added" }])
    const movedBatch = await batchRow(moved.batchId)
    expect(movedBatch.unsortedPages).toBe(0)
    expect(await setExists(movedBatch.stagingNoteSetId)).toBe(false)
    expect(await countUnsortedPages(ORG)).toBe(1)
  })

  it("moves a page's duplicate with it and refuses pages that are not unsorted", async () => {
    const a = await seedClosedBatch([[UNTITLED, UNTITLED]])
    await groupBatch(a.batchId, ORG)
    const [primary, twin] = (await loadStagingArea(ORG)).sections[0].pages.map((p) => p.id)
    const db = connectTestDb()
    await db.update(files).set({ duplicateOfId: primary }).where(eq(files.id, twin))
    expect((await loadStagingArea(ORG)).sections[0].pages).toEqual([expect.objectContaining({ id: primary, duplicateIds: [twin] })])

    const { noteSetId, moved } = await placeStagingPages(ORG, [primary], { kind: "new" })
    expect(moved).toBe(2)
    expect(await pagesIn(noteSetId)).toBe(2)
    await expect(placeStagingPages(ORG, [primary], { kind: "new" })).rejects.toThrow("ikke usorterte")
  })
})

describe.skipIf(!hasTestDb)("resortStagingPages: Sorter på nytt", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    kickReadyCheck.mockReset()
    await resetDb()
  })

  /** Store a new reading for a page, as "Kjør OCR på nytt" would: a new
   *  result always comes with a new updatedAt (lib/process-and-store.ts),
   *  which is what tells the kept parse (lib/staged-page-evidence.ts) apart.
   *  A minute ahead, so it never lands in the insert's own millisecond. */
  async function reread(fileId: string, lines: PageLines) {
    await connectTestDb()
      .update(stageRuns)
      .set({
        result: { ocrText: lines.map((l) => l.text).join("\n"), lines, rawLines: lines, pageHeight: 1000 },
        updatedAt: new Date(Date.now() + 60_000),
      })
      .where(eq(stageRuns.fileId, fileId))
  }

  it("makes a set of picked pages that read as one song now, and leaves the rest", async () => {
    const { resortStagingPages } = await import("./ingest-grouping.js")
    const seeded = await seedClosedBatch([[UNTITLED, UNTITLED, UNTITLED]])
    await groupBatch(seeded.batchId, ORG)
    const before = await loadStagingArea(ORG)
    const ids = before.sections.flatMap((s) => s.pages.map((p) => p.id))
    expect(ids).toHaveLength(3)

    // The first two pages read better now: a credited cover and its part.
    const db = connectTestDb()
    const ordered = await db.select({ id: files.id, sortOrder: files.sortOrder }).from(files).where(eq(files.noteSetId, seeded.stagingId))
    const [a, b] = ordered.sort((x, y) => x.sortOrder - y.sortOrder).map((r) => r.id)
    await reread(a, [...CREDITED_COVER, CATALOG])
    await reread(b, [...TITLED_PART, CATALOG])

    // Only the picked pages are sorted: an untitled page next to them would
    // follow the title by scan order, as at upload, if it were picked too.
    const result = await resortStagingPages(ORG, [a, b])
    expect(result.noteSetIds).toHaveLength(1)
    const [setId] = result.noteSetIds
    expect(await pagesIn(setId)).toBe(2)
    expect(await pagesIn(seeded.stagingId)).toBe(1)
    expect((await batchRow(seeded.batchId)).unsortedPages).toBe(1)
    expect(kickReadyCheck).toHaveBeenCalledWith(setId, ORG)
    const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, setId) })
    expect(set?.ingestTitle?.toLowerCase()).toBe("loch lomond")
    expect(set?.reviewReason).toBeNull()
  })

  it("never adds to an existing set unasked: a match is offered in review", async () => {
    const { resortStagingPages } = await import("./ingest-grouping.js")
    const existing = await seedNoteSet({ orgId: ORG, title: "Loch Lomond", pipelineStatus: "done" })
    const seeded = await seedClosedBatch([[UNTITLED, UNTITLED]])
    await groupBatch(seeded.batchId, ORG)
    const db = connectTestDb()
    const ordered = await db.select({ id: files.id, sortOrder: files.sortOrder }).from(files).where(eq(files.noteSetId, seeded.stagingId))
    const [a, b] = ordered.sort((x, y) => x.sortOrder - y.sortOrder).map((r) => r.id)
    await reread(a, CREDITED_COVER)
    await reread(b, TITLED_PART)

    const { noteSetIds } = await resortStagingPages(ORG, [a, b])
    expect(noteSetIds).toHaveLength(1)
    expect(noteSetIds[0]).not.toBe(existing)
    const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, noteSetIds[0]) })
    expect(set?.reviewReason).toBe("similar")
    expect(set?.reviewCandidates).toEqual([existing])
    // Every page left: the holder is gone.
    expect(await setExists(seeded.stagingId)).toBe(false)
  })

  it("leaves ignored pages out, and pages that still read as nothing", async () => {
    const { resortStagingPages } = await import("./ingest-grouping.js")
    const seeded = await seedClosedBatch([[UNTITLED, UNTITLED]])
    await groupBatch(seeded.batchId, ORG)
    const db = connectTestDb()
    const ids = (await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, seeded.stagingId))).map((r) => r.id)
    await db.update(files).set({ ignoredAt: new Date(), ignoredSource: "manual" }).where(eq(files.id, ids[0]))
    await reread(ids[0], CREDITED_COVER)

    const result = await resortStagingPages(ORG, ids)
    expect(result.noteSetIds).toEqual([])
    expect(await pagesIn(seeded.stagingId)).toBe(2)
  })
})
