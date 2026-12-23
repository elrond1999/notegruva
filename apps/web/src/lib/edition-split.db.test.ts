import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import { files, ingestBatches, noteSets, stageRuns } from "../db/schema.js"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"

// The ready-check and Phase 2 run for real on seeded OCR. Replaced: the worker
// that is asked for afterwards, and the plan check (WorkOS).
const analyzeWhenStill = vi.fn<(ids: string[], orgId: string) => void>()
const kickReadyCheck = vi.fn<(id: string, orgId: string) => void>()
const assertCanCreateNoteSet = vi.fn(async () => {})
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill, kickReadyCheck, kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet }))

const { startNoteSetPipeline } = await import("@/lib/note-set-ready")
const { applySplitSuggestion } = await import("@/lib/note-set-split")
const { mergeNoteSetInto } = await import("@/lib/note-set-merge")
const { recordManualAction } = await import("@/lib/manual-actions")
const { checkForDuplicateSet } = await import("@/lib/note-set-duplicates")
const { groupBatch } = await import("@/lib/ingest-grouping")
const { loadEditions } = await import("@/lib/edition-links")
const { parseSplitSuggestion } = await import("@/lib/split-suggestion")

const ORG = "test-org"
const NAMES = ["Flute", "Oboe", "Bassoon", "Bb Clarinet", "Eb Alto Saxophone", "Bb Trumpet", "Trombone"]

describe.skipIf(!hasTestDb)("two editions of one song", () => {
  beforeAll(() => {
    connectTestDb()
    vi.stubEnv("ANTHROPIC_API_KEY", "")
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await disconnectTestDb()
  })
  beforeEach(async () => {
    vi.clearAllMocks()
    assertCanCreateNoteSet.mockImplementation(async () => {})
    hash = 1
    await resetDb()
  })

  // Far apart from each other, so no page looks like a copy of another.
  let hash = 1
  const nextHash = () => (BigInt.asUintN(64, BigInt(hash++) * 0x9e3779b97f4a7c15n)).toString(16).padStart(16, "0")

  async function seedPage(noteSetId: string, lines: string[], sortOrder: number): Promise<string> {
    const id = await seedFile({ noteSetId, status: "done", cleanAnalysis: { isBlank: false }, sortOrder })
    const ocr = lines.map((text, i) => ({ text, centerY: 30 + i * 25, height: i === 1 ? 30 : 12 }))
    await connectTestDb().insert(stageRuns).values({
      id: `extract-${id}`,
      stage: "extract",
      fileId: id,
      noteSetId,
      status: "done",
      result: { ocrText: lines.join("\n"), lines: ocr, rawLines: ocr, pageHeight: 1000, imageHash: nextHash(), ocrUpscaled: true },
    })
    return id
  }

  const band = (name: string) => [name, "Evening Song", "For Concert Band", "Arr. Anna Berg"]
  const flex = (name: string, i: number) => [`Part ${(i % 4) + 1} in C`, "Evening Song", name, "For Concert Band!", "Arr. Anna Berg"]
  // Prints the header of neither.
  const small = (name: string) => [name]

  async function seedEditions(kinds: Array<"band" | "flex" | "small">, set: Partial<typeof noteSets.$inferInsert> = {}) {
    const id = await seedNoteSet({ pipelineStatus: "file_processing", storageMode: "local", ...set })
    const pages = { band: [] as string[], flex: [] as string[], small: [] as string[] }
    let at = 0
    for (const kind of kinds) {
      for (const [i, name] of NAMES.entries()) {
        const lines = kind === "band" ? band(name) : kind === "flex" ? flex(name, i) : small(name)
        pages[kind].push(await seedPage(id, lines, at++))
      }
    }
    return { id, pages }
  }

  const readSet = async (id: string) => {
    const set = await connectTestDb().query.noteSets.findFirst({ where: eq(noteSets.id, id) })
    if (!set) throw new Error("no set")
    return set
  }
  const pagesOf = async (id: string) =>
    (await connectTestDb().select({ id: files.id }).from(files).where(eq(files.noteSetId, id))).map((r) => r.id).sort()
  const editionsOf = async (id: string) =>
    connectTestDb().query.noteSets.findMany({ where: eq(noteSets.editionOfNoteSetId, id) })

  it("moves the numbered edition to a set of its own", async () => {
    const { id, pages } = await seedEditions(["band", "flex"])
    await startNoteSetPipeline(id, ORG)

    const [made, ...more] = await editionsOf(id)
    expect(more).toEqual([])
    expect(await pagesOf(made.id)).toEqual([...pages.flex].sort())
    expect(await pagesOf(id)).toEqual([...pages.band].sort())
    expect(made.title).toMatch(/^Evening Song \(flex\)$/i)
    expect((await readSet(id)).splitSuggestion).toBeNull()
    expect(analyzeWhenStill).toHaveBeenCalledWith([id, made.id], ORG)

    // The next analysis of each: the name stays, the parts are read, and
    // nothing more is split.
    await startNoteSetPipeline(made.id, ORG)
    await startNoteSetPipeline(id, ORG)
    const flexSet = await readSet(made.id)
    expect(flexSet.title).toMatch(/\(flex\)$/)
    expect(JSON.stringify(flexSet.expectedInstruments)).toContain('"part":"1"')
    expect((await readSet(id)).title).not.toMatch(/flex/)
    expect(await editionsOf(id)).toHaveLength(1)
    expect((await readSet(id)).splitSuggestion).toBeNull()

    expect(await loadEditions(ORG, await readSet(id))).toMatchObject([{ id: made.id, relation: "to", settled: true }])
    expect(await loadEditions(ORG, flexSet)).toMatchObject([{ id, relation: "from" }])
  })

  it("lists the new set in the batch the pages came with", async () => {
    const { id } = await seedEditions(["band", "flex"])
    await connectTestDb().insert(ingestBatches).values({
      id: "batch", orgId: ORG, channel: "sftp", status: "grouped", quietAt: new Date(),
      stagingNoteSetId: id, outcome: [{ noteSetId: id, kind: "new" }],
    })
    await startNoteSetPipeline(id, ORG)
    const [made] = await editionsOf(id)
    const batch = await connectTestDb().query.ingestBatches.findFirst({ where: eq(ingestBatches.id, "batch") })
    expect(batch?.outcome).toEqual([{ noteSetId: id, kind: "new" }, { noteSetId: made.id, kind: "new" }])
  })

  it("only suggests a third edition, also after the numbered one has left", async () => {
    const { id, pages } = await seedEditions(["band", "flex", "small"])
    await startNoteSetPipeline(id, ORG)
    expect(await pagesOf(id)).toEqual([...pages.band, ...pages.small].sort())

    await startNoteSetPipeline(id, ORG)
    const pieces = parseSplitSuggestion((await readSet(id)).splitSuggestion)?.pieces
    expect(pieces?.map((p) => [p.edition, p.fileIds.length])).toEqual([["ordinary", 7], ["third", 7]])

    const [third] = await applySplitSuggestion(ORG, id)
    expect(await pagesOf(third.targetId)).toEqual([...pages.small].sort())
    expect((await readSet(third.targetId)).title).not.toMatch(/flex/)
    expect((await readSet(third.targetId)).editionOfNoteSetId).toBe(id)
  })

  describe("in a set someone has worked on", () => {
    async function expectOnlySuggested(id: string) {
      expect(await editionsOf(id)).toEqual([])
      const pieces = parseSplitSuggestion((await readSet(id)).splitSuggestion)?.pieces
      expect(pieces?.map((p) => p.edition)).toEqual(["ordinary", "flex"])
    }

    it.each([
      ["an approved page", { pageApprovedAt: new Date() }],
      ["a page marked for a new scan", { rescanRequestedAt: new Date() }],
      ["a page type set by hand", { pageCategory: "cover" as const, pageCategorySource: "manual" as const }],
    ])("only suggests with %s", async (_, change) => {
      const { id, pages } = await seedEditions(["band", "flex"])
      await connectTestDb().update(files).set(change).where(eq(files.id, pages.band[0]))
      await startNoteSetPipeline(id, ORG)
      await expectOnlySuggested(id)
    })

    it("only suggests once the set was uploaded", async () => {
      const { id } = await seedEditions(["band", "flex"], { externalIngestedAt: new Date() })
      await startNoteSetPipeline(id, ORG)
      await expectOnlySuggested(id)
    })

    it("only suggests when a person merged a set into this one", async () => {
      const { id } = await seedEditions(["band", "flex"])
      await recordManualAction({ action: "set.merge", orgId: ORG, noteSetId: "gone", after: { targetId: id } })
      await startNoteSetPipeline(id, ORG)
      await expectOnlySuggested(id)
    })

    it("only suggests when the org has no room for another set", async () => {
      assertCanCreateNoteSet.mockRejectedValue(new Error("full"))
      const { id } = await seedEditions(["band", "flex"])
      await startNoteSetPipeline(id, ORG)
      await expectOnlySuggested(id)
    })

    it("gives the new set what a person typed on the old one", async () => {
      const { id, pages } = await seedEditions(["band", "flex"], {
        title: "Kveldssang", composer: ["Per Lie"], typedFields: ["title", "composer"],
      })
      await connectTestDb().update(files).set({ pageApprovedAt: new Date() }).where(eq(files.id, pages.band[0]))
      await startNoteSetPipeline(id, ORG)
      const [made] = await applySplitSuggestion(ORG, id)
      expect(await pagesOf(made.targetId)).toEqual([...pages.flex].sort())
      await startNoteSetPipeline(made.targetId, ORG)
      expect(await readSet(made.targetId)).toMatchObject({ title: "Kveldssang (flex)", composer: ["Per Lie"] })
    })
  })

  it("never splits a set again once its editions were merged, and hides no sheet as a copy", async () => {
    const { id, pages } = await seedEditions(["band", "flex"])
    await startNoteSetPipeline(id, ORG)
    const [made] = await editionsOf(id)
    await startNoteSetPipeline(made.id, ORG)
    await mergeNoteSetInto(ORG, made.id, id)
    await startNoteSetPipeline(id, ORG)

    expect(await editionsOf(id)).toEqual([])
    expect(await pagesOf(id)).toEqual([...pages.band, ...pages.flex].sort())
    const rows = await connectTestDb().select({ dup: files.duplicateOfId }).from(files).where(eq(files.noteSetId, id))
    expect(rows.filter((r) => r.dup !== null)).toEqual([])
  })

  it("keeps the other editions when their set is merged into another one", async () => {
    const first = await seedNoteSet({ pipelineStatus: "done", title: "Evening Song" })
    const second = await seedNoteSet({ pipelineStatus: "done", title: "Evening Song" })
    const edition = await seedNoteSet({ pipelineStatus: "done", title: "Evening Song (flex)", editionOfNoteSetId: first })
    await mergeNoteSetInto(ORG, first, second)
    expect((await readSet(edition)).editionOfNoteSetId).toBe(second)
    expect((await readSet(second)).splitSuggestionDismissedAt).toBeNull()
  })

  describe("sorting", () => {
    async function seedSplit() {
      const { id } = await seedEditions(["band", "flex"])
      await startNoteSetPipeline(id, ORG)
      const [made] = await editionsOf(id)
      await startNoteSetPipeline(made.id, ORG)
      await startNoteSetPipeline(id, ORG)
      return { ordinary: id, numbered: made.id }
    }

    async function seedBatch(id: string, pages: string[][]) {
      const staging = await seedNoteSet({ pipelineStatus: "file_processing", storageMode: "local", ingestBatchId: id })
      await connectTestDb().insert(ingestBatches).values({
        id, orgId: ORG, channel: "sftp", status: "closed", quietAt: new Date(), stagingNoteSetId: staging,
      })
      const ids: string[] = []
      for (const [i, lines] of pages.entries()) ids.push(await seedPage(staging, lines, i))
      return ids
    }

    it("sends later pages to the edition they are of", async () => {
      const { ordinary, numbered } = await seedSplit()
      const ids = await seedBatch("later", [band("Bb Trumpet 2"), band("Bb Trumpet 3"), flex("Horn in F", 0), flex("Tuba", 1)])
      await groupBatch("later", ORG)
      const rows = await connectTestDb().select({ id: files.id, set: files.noteSetId }).from(files)
      const setOf = new Map(rows.map((r) => [r.id, r.set]))
      expect(ids.map((id) => setOf.get(id))).toEqual([ordinary, ordinary, numbered, numbered])
    })

    it("never takes the two for the same song", async () => {
      const { ordinary, numbered } = await seedSplit()
      await connectTestDb().insert(ingestBatches).values({
        id: "b", orgId: ORG, channel: "sftp", status: "grouped", quietAt: new Date(), stagingNoteSetId: ordinary,
      })
      for (const id of [ordinary, numbered]) {
        await connectTestDb().update(noteSets).set({ ingestBatchId: "b", duplicateCheckedAt: null }).where(eq(noteSets.id, id))
        expect(await checkForDuplicateSet(id, ORG)).toBe("none")
      }
    })

    it("asks about the right edition when another set has the song's title", async () => {
      const { ordinary } = await seedSplit()
      const third = await seedNoteSet({ pipelineStatus: "done", title: "Evening Song", ingestBatchId: "x" })
      expect(await checkForDuplicateSet(third, ORG)).toBe("review")
      expect((await readSet(third)).reviewCandidates).toEqual([ordinary])
    })
  })
})
