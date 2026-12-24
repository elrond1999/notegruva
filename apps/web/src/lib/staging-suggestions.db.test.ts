import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, noteSets, ingestBatchDocuments, ingestBatches, stageRuns } from "../db/schema.js"
import { createId } from "./ids.js"

// Placing pages re-arms the target's ready-check through the kick module.
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck: vi.fn(), kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => undefined) }))
// Moving pages out of a set re-analyzes the source.
vi.mock("@/lib/reprocess", () => ({ rerunNoteSetPipeline: vi.fn() }))

const { groupBatch, placeStagingPages } = await import("./ingest-grouping.js")
const { movePagesToStaging } = await import("./note-set-split.js")
const { loadStagingArea, loadSuggestionForSet } = await import("./staging-area.js")
const { dismissSuggestions } = await import("./staging-suggestions.js")

const ORG = "org-a"

function line(text: string, height: number, centerY: number) {
  return { text, height, centerY, centerX: 500 }
}
type PageLines = ReturnType<typeof line>[]

/** A part page with no printed title: its largest line is a dynamic. */
const UNTITLED: PageLines = [line("mp", 30, 120), line("Trumpet in Bb", 20, 60)]
/** A part page whose largest line is the song's title: a weak title. */
const TITLED_PART: PageLines = [line("Loch Lomond", 40, 90), line("Trumpet in Bb", 20, 50)]
/** The publisher's catalog number, printed at the foot of every page of a piece. */
const CATALOG = line("BDM00030", 12, 985)

async function addExtract(fileId: string, noteSetId: string, lines: PageLines) {
  await connectTestDb()
    .insert(stageRuns)
    .values({
      id: createId(),
      stage: "extract",
      fileId,
      noteSetId,
      status: "done",
      result: { ocrText: lines.map((l) => l.text).join("\n"), lines, rawLines: lines, pageHeight: 1000 },
    })
}

/** A printer batch, one file per page, grouped: what grouping could not
 *  place is left in the staging area. Returns the page ids in order. */
async function stagePages(pages: PageLines[]): Promise<string[]> {
  const db = connectTestDb()
  const batchId = createId()
  const stagingId = await seedNoteSet({ orgId: ORG, title: "Skanning fra skriveren", ingestBatchId: batchId })
  await db.insert(ingestBatches).values({
    id: batchId,
    orgId: ORG,
    channel: "sftp",
    status: "closed",
    quietAt: new Date(),
    stagingNoteSetId: stagingId,
    closedAt: new Date(),
  })
  const ids: string[] = []
  for (const [i, lines] of pages.entries()) {
    const documentId = createId()
    const sortOrder = 1 + i * 100
    await db.insert(ingestBatchDocuments).values({ id: documentId, batchId, name: "scan.pdf", size: 1, sortStart: sortOrder })
    const fileId = await seedFile({ noteSetId: stagingId, status: "done", sortOrder })
    await db.update(files).set({ batchDocumentId: documentId }).where(eq(files.id, fileId))
    await addExtract(fileId, stagingId, lines)
    ids.push(fileId)
  }
  await groupBatch(batchId, ORG)
  return ids
}

/** A note set that exists, with pages that print these lines. */
async function seedSet(title: string, pages: PageLines[] = [], extra: Parameters<typeof seedNoteSet>[0] = {}) {
  const setId = await seedNoteSet({ orgId: ORG, title, pipelineStatus: "done", ...extra })
  const fileIds: string[] = []
  for (const [i, lines] of pages.entries()) {
    const fileId = await seedFile({ noteSetId: setId, status: "done", sortOrder: i })
    await addExtract(fileId, setId, lines)
    fileIds.push(fileId)
  }
  return { setId, fileIds }
}

describe.skipIf(!hasTestDb)("suggestions for unsorted pages", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("suggests an unsorted page for a set made later that has the title the page reads", async () => {
    const [titled, untitled] = await stagePages([TITLED_PART, UNTITLED])
    expect((await loadStagingArea(ORG)).suggestions).toEqual([])

    const { setId } = await seedSet("Loch Lomond")
    const area = await loadStagingArea(ORG)
    expect(area.suggestions).toEqual([
      {
        setIds: [setId],
        pages: [expect.objectContaining({ id: titled })],
        reasons: [{ kind: "title", title: "Loch Lomond" }],
      },
    ])
    // A suggested page shows with its suggestion, not in its section too.
    expect(area.sections.flatMap((s) => s.pages.map((p) => p.id))).toEqual([untitled])
    expect(await loadSuggestionForSet(ORG, setId)).toMatchObject({ pages: [{ id: titled }] })
  })

  it("suggests the set whose pages print the same catalog number, with no title on the page", async () => {
    const [staged] = await stagePages([[...UNTITLED, CATALOG]])
    const { setId } = await seedSet("Amazing Grace", [[...UNTITLED, CATALOG]])
    await seedSet("Mambo", [UNTITLED])
    expect(await loadSuggestionForSet(ORG, setId)).toEqual({
      setIds: [setId],
      pages: [expect.objectContaining({ id: staged })],
      reasons: [{ kind: "catalog", catalog: "BDM00030" }],
    })
  })

  it("can match an expected voice without an assigned page", async () => {
    const [page] = await stagePages([[
      line("March from the winter festival 1985", 60, 100),
      line("Harbour Festival", 30, 135),
      line("2. Klarinett i B", 20, 60),
    ]])
    const { setId } = await seedSet("Harbour Festival")
    expect(await loadSuggestionForSet(ORG, setId)).toBeNull()
    await connectTestDb().update(noteSets).set({
      expectedInstruments: [{ name: "clarinet", key: "Bb", voice: 2 }],
    }).where(eq(noteSets.id, setId))
    expect(await loadSuggestionForSet(ORG, setId)).toMatchObject({ pages: [{ id: page }] })
  })

  it("offers both editions when a stored header matches the title and an assigned part", async () => {
    const header = [line("March from the winter festival 1985", 60, 100), line("Harbour Festival", 30, 135), line("2. Klarinett i B", 20, 60)]
    const [page] = await stagePages([header])
    const first = await seedSet("Harbour Festival", [header])
    const second = await seedSet("Harbour Festival v2", [header])
    const other = await seedSet("Harbour Festival", [header], { orgId: "org-b" })
    for (const set of [first, second, other]) {
      await connectTestDb().update(files).set({
        pageCategory: "instrument",
        assignedInstrument: { name: "clarinet", key: "Bb", voice: 2 },
      }).where(eq(files.id, set.fileIds[0]))
    }

    const area = await loadStagingArea(ORG)
    const suggestion = area.suggestions.find((item) => item.pages.some((file) => file.id === page))
    expect(suggestion?.setIds.sort()).toEqual([first.setId, second.setId].sort())
    expect(suggestion?.reasons).toEqual([{ kind: "title-and-voice", title: "Harbour Festival" }])
    const { noteSetId } = (await connectTestDb().query.files.findFirst({ where: eq(files.id, page) }))!
    expect(noteSetId).not.toBe(first.setId)
    expect(noteSetId).not.toBe(second.setId)
    expect(await loadSuggestionForSet(ORG, first.setId)).toMatchObject({ pages: [{ id: page }] })
    await dismissSuggestions(ORG, [page], first.setId)
    expect(await loadSuggestionForSet(ORG, first.setId)).toBeNull()
    expect(await loadSuggestionForSet(ORG, second.setId)).toMatchObject({ pages: [{ id: page }] })
  })

  it("reads a dashed catalog number printed under the title of the set's pages", async () => {
    // C. L. Barnhouse prints it 14 to 16% down the page, never in the footer.
    const BARNHOUSE = line("012-3564-00", 12, 150)
    const [staged] = await stagePages([[...UNTITLED, BARNHOUSE]])
    const { setId } = await seedSet("Goddess of Fire", [[...UNTITLED, BARNHOUSE]])
    expect(await loadSuggestionForSet(ORG, setId)).toMatchObject({
      pages: [{ id: staged }],
      reasons: [{ kind: "catalog", catalog: "012-3564-00" }],
    })
  })

  it("does not suggest a page again for a set a person said no to", async () => {
    const [titled] = await stagePages([TITLED_PART])
    const { setId } = await seedSet("Loch Lomond")
    const other = await seedSet("Loch Lomond", [], { arranger: ["Frank Ticheli"] })
    expect((await loadStagingArea(ORG)).suggestions[0].setIds.sort()).toEqual([setId, other.setId].sort())

    await expect(dismissSuggestions(ORG, [titled], setId)).resolves.toBe(1)
    expect(await loadSuggestionForSet(ORG, setId)).toBeNull()
    expect((await loadStagingArea(ORG)).suggestions).toEqual([
      expect.objectContaining({ setIds: [other.setId], pages: [expect.objectContaining({ id: titled })] }),
    ])
    // Another org's set and pages are left alone.
    await expect(dismissSuggestions("org-b", [titled], other.setId)).resolves.toBe(0)
  })

  it("never suggests a page back to the set a person moved it out of", async () => {
    const { setId, fileIds } = await seedSet("Loch Lomond", [TITLED_PART, TITLED_PART])
    await movePagesToStaging(ORG, setId, [fileIds[1]])
    expect(await loadSuggestionForSet(ORG, setId)).toBeNull()
    expect((await loadStagingArea(ORG)).suggestions).toEqual([])
  })

  it("leaves out a set the sync holds", async () => {
    await stagePages([TITLED_PART])
    const { setId } = await seedSet("Loch Lomond", [], { externalIngestStatus: "running" })
    expect(await loadSuggestionForSet(ORG, setId)).toBeNull()
  })

  it("stops suggesting a page once it is placed", async () => {
    const [titled] = await stagePages([TITLED_PART])
    const { setId } = await seedSet("Loch Lomond")
    await placeStagingPages(ORG, [titled], { kind: "existing", noteSetId: setId })
    expect(await loadSuggestionForSet(ORG, setId)).toBeNull()
  })

  it("groups unsorted pages that read one title in their section", async () => {
    // Pages a person picked out of a set wait for a person or a later batch;
    // grouping would make two pages of one batch that agree on a title a song.
    const { setId, fileIds } = await seedSet("Mambo", [UNTITLED, TITLED_PART, UNTITLED, TITLED_PART, UNTITLED])
    await movePagesToStaging(ORG, setId, fileIds.slice(0, 4))
    const [section] = (await loadStagingArea(ORG)).sections
    expect(section.clusters.map((c) => [c.kind, c.label, c.pages.length])).toEqual([
      ["title", "Loch Lomond", 2],
      ["loose", null, 2],
    ])
  })
})
