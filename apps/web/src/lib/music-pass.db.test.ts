import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { files, ingestBatches as ingestBatchesTable, manualActions, musicMatches, noteSets, omrJobs, stageRuns } from "@/db/schema"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb } from "@/test/db"
import { createId } from "@/lib/ids"
import { readWaitingPages, seedMusicBatch, TUNE_SCORES } from "@/test/music-batch"

// Placing pages re-arms the target's ready-check through the kick module.
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck: vi.fn(), kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => undefined) }))
vi.mock("@/lib/reprocess", () => ({ rerunNoteSetPipeline: vi.fn() }))
// The org's flags come from WorkOS.
const getOrgFeatureFlags = vi.fn(async (): Promise<ReadonlySet<string>> => new Set(["music"]))
vi.mock("@/lib/auth", () => ({ getOrgFeatureFlags }))
const startOmrMachine = vi.fn(async () => "started" as const)
vi.mock("@/lib/omr-machine", () => ({ startOmrMachine }))

const { finishMusicPass, finishMusicPassIfRead, queueMusicPass, sweepMusicPass, startMusicPass } = await import(
  "@/lib/music-pass"
)
const { loadStagingArea } = await import("@/lib/staging-area")
const { barFactsUrls, readBarFacts } = await import("@/lib/bar-facts-store")
const { getStorage } = await import("@/lib/storage")
const { isMusicSuggestion } = await import("@/lib/music-suggestions")
const { dismissSuggestions } = await import("@/lib/staging-suggestions")
const { movePagesToStaging } = await import("@/lib/note-set-split")

const ORG = "org-a"

const setOf = async (fileId: string) =>
  (await connectTestDb().select({ noteSetId: files.noteSetId }).from(files).where(eq(files.id, fileId)))[0]?.noteSetId
const matches = () => connectTestDb().select().from(musicMatches)

describe.skipIf(!hasTestDb)("the music pass", () => {
  let blobDir = ""
  beforeAll(async () => {
    connectTestDb()
    blobDir = await mkdtemp(join(tmpdir(), "notegruva-music-"))
    process.env.LOCAL_BLOB_DIR = blobDir
    process.env.BLOB_PATH_PREFIX = "test"
  })
  afterAll(async () => {
    await disconnectTestDb()
    await rm(blobDir, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await resetDb()
    process.env.OMR_SECRET = "s3cret"
    getOrgFeatureFlags.mockReset().mockResolvedValue(new Set(["music"]))
    startOmrMachine.mockClear()
  })

  /** An unsorted page of tune A, and one set for each of the other tunes. */
  const fourTunes = (over: Partial<Parameters<typeof seedMusicBatch>[0]> = {}) =>
    seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-a"],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b"] },
        { title: "Amazing Grace", tunes: ["tune-c"] },
        { title: "Scarborough Fair", tunes: ["tune-d"] },
      ],
      ...over,
    })

  it("queues the unsorted page and one page of each set with the same staff width, and starts the machine", async () => {
    const batch = await fourTunes()
    const queued = await queueMusicPass(batch.batchId, ORG)
    expect(queued).toEqual({ status: "queued", pages: 1, toRead: 4, machine: "started" })
    const jobs = await connectTestDb().select().from(omrJobs)
    expect(jobs.map((j) => j.fileId).sort()).toEqual([...batch.unsorted, ...batch.sets.flatMap((s) => s.fileIds)].sort())
    expect(startOmrMachine).toHaveBeenCalledTimes(1)
  })

  it("places a page whose music clearly matches one set, with the score the study gives", async () => {
    const batch = await fourTunes()
    await queueMusicPass(batch.batchId, ORG)
    await finishMusicPassIfRead(batch.batchId)
    expect(await matches()).toEqual([]) // pages still wait: no verdict yet

    await readWaitingPages(batch)
    await finishMusicPassIfRead(batch.batchId)
    const [page] = batch.unsorted
    const [lomond, grace] = batch.sets
    expect(await setOf(page)).toBe(lomond.id)
    const [match] = await matches()
    expect(match).toMatchObject({ fileId: page, noteSetId: lomond.id, orgId: ORG, nextNoteSetId: grace.id })
    expect(match.placedAt).not.toBeNull()
    // The four pages read are the pile the fixture's scores were made with.
    expect(match.score).toBeCloseTo(TUNE_SCORES["tune-a tune-b"], 3)
    expect(match.nextScore).toBeCloseTo(TUNE_SCORES["tune-a tune-c"], 3)
  })

  it("makes the verdict once: a second run changes nothing", async () => {
    const batch = await fourTunes()
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    const first = await finishMusicPass(batch.batchId)
    const second = await finishMusicPass(batch.batchId)
    expect(first).toMatchObject({ pages: 1, read: 4, matched: 1, placed: 1, suggested: 0 })
    expect(second).toMatchObject({ matched: 0, placed: 0 })
    expect(await matches()).toHaveLength(1)
  })

  it("queues a replacement reference before scoring a rebuilt plan", async () => {
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-a"],
      sets: [{ title: "Loch Lomond", tunes: ["tune-b", "tune-b", "tune-b", "tune-b"] }],
    })
    await queueMusicPass(batch.batchId, ORG)
    const db = connectTestDb()
    const queued = new Set((await db.select().from(omrJobs)).map((job) => job.fileId))
    const reference = batch.sets[0].fileIds.find((id) => queued.has(id))!
    const replacement = batch.sets[0].fileIds.find((id) => !queued.has(id))!
    await db.update(files).set({ duplicateOfId: replacement }).where(eq(files.id, reference))

    await readWaitingPages(batch)
    await finishMusicPassIfRead(batch.batchId)
    expect(await matches()).toEqual([])
    expect(await db.select().from(omrJobs).where(eq(omrJobs.status, "pending"))).toEqual([
      expect.objectContaining({ fileId: replacement, scoredAt: null }),
    ])
    expect(startOmrMachine).toHaveBeenCalledTimes(2)

    await readWaitingPages(batch)
    await finishMusicPassIfRead(batch.batchId)
    const [job] = await db.select().from(omrJobs).where(eq(omrJobs.fileId, replacement))
    expect(job.scoredAt).not.toBeNull()
  })

  it("suggests both sets, and moves nothing, when two sets match as well", async () => {
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-a"],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b"] },
        { title: "Amazing Grace", tunes: ["tune-b"] },
      ],
    })
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    const result = await finishMusicPass(batch.batchId)
    expect(result).toMatchObject({ matched: 1, placed: 0, suggested: 1 })
    const [page] = batch.unsorted
    expect(await setOf(page)).toBe(batch.stagingId)

    const area = await loadStagingArea(ORG)
    expect(area.suggestions).toEqual([
      {
        setIds: batch.sets.map((s) => s.id).sort((a, b) => a.localeCompare(b)),
        pages: [expect.objectContaining({ id: page })],
        reasons: [{ kind: "music" }],
      },
    ])
    expect(await isMusicSuggestion(ORG, [page], batch.sets[0].id)).toBe(true)

    // "Ikke her" for one set leaves the other.
    await dismissSuggestions(ORG, [page], batch.sets[0].id)
    expect((await loadStagingArea(ORG)).suggestions.map((s) => s.setIds)).toEqual([[batch.sets[1].id]])
    expect(await isMusicSuggestion(ORG, [page], batch.sets[1].id)).toBe(true)

    // Without the flag the suggestion is not shown; the match stays stored.
    getOrgFeatureFlags.mockResolvedValue(new Set())
    expect((await loadStagingArea(ORG)).suggestions).toEqual([])
    expect(await matches()).toHaveLength(1)
  })

  it("shows the suggestion from the page's text, not the one from its music, when it has both", async () => {
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-a"],
      unsortedTitle: "Loch Lomond",
      sets: [
        { title: "Loch Lomond", tunes: ["tune-c"] },
        { title: "Amazing Grace", tunes: ["tune-b"] },
      ],
    })
    const [page] = batch.unsorted
    const [lomond, grace] = batch.sets
    await connectTestDb().insert(musicMatches).values({ fileId: page, noteSetId: grace.id, orgId: ORG, score: 20 })
    const { suggestions } = await loadStagingArea(ORG)
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]).toMatchObject({ setIds: [lomond.id], reasons: [{ kind: "title" }] })
    expect(await isMusicSuggestion(ORG, [page], lomond.id)).toBe(false)
  })

  it("names the bar facts of read pages, so they are deleted with the pages", async () => {
    const batch = await fourTunes()
    const storage = getStorage("local")
    expect(await barFactsUrls([...batch.tunes.keys()], storage)).toEqual([])
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    const urls = await barFactsUrls(batch.unsorted, storage)
    expect(urls).toEqual([storage.getUrl(batch.unsorted[0], "bars")])
    expect((await readBarFacts(batch.unsorted)).size).toBe(1)
    await storage.deleteByUrls(urls)
    // A page whose blob is gone counts as not read.
    expect((await readBarFacts(batch.unsorted)).size).toBe(0)
  })

  it("only suggests for a set whose pages a person has all reviewed, however clear the match", async () => {
    const batch = await fourTunes()
    await connectTestDb()
      .update(files)
      .set({ pageApprovedAt: new Date() })
      .where(eq(files.noteSetId, batch.sets[0].id))
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ matched: 1, placed: 0, suggested: 1 })
    expect(await setOf(batch.unsorted[0])).toBe(batch.stagingId)
    expect((await matches())[0].placedAt).toBeNull()
  })

  it("stores nothing when the music matches no set well enough", async () => {
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-d"],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b"] },
        { title: "Amazing Grace", tunes: ["tune-c"] },
      ],
    })
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ pages: 1, matched: 0, placed: 0, suggested: 0 })
    expect(await matches()).toEqual([])
    expect((await loadStagingArea(ORG)).suggestions).toEqual([])
  })

  it("does not compare with a set whose staves have another width", async () => {
    const batch = await fourTunes()
    // The unsorted page was scanned at another size than every set's pages.
    await connectTestDb()
      .update(stageRuns)
      .set({ result: sql`jsonb_set(${stageRuns.result}, '{staffWidth}', '0.7'::jsonb)` })
      .where(eq(stageRuns.fileId, batch.unsorted[0]))
    expect(await queueMusicPass(batch.batchId, ORG)).toEqual({ status: "skipped", reason: "no candidates" })
    expect(await connectTestDb().select().from(omrJobs)).toEqual([])
  })

  it("does nothing for an org without the flag, or with no OMR service", async () => {
    const batch = await fourTunes()
    getOrgFeatureFlags.mockResolvedValue(new Set())
    expect(await queueMusicPass(batch.batchId, ORG)).toEqual({ status: "off" })
    getOrgFeatureFlags.mockResolvedValue(new Set(["music"]))
    delete process.env.OMR_SECRET
    expect(await queueMusicPass(batch.batchId, ORG)).toEqual({ status: "off" })
    startMusicPass(batch.batchId, ORG)
    expect(await connectTestDb().select().from(omrJobs)).toEqual([])
    expect(startOmrMachine).not.toHaveBeenCalled()
  })

  it("places nothing when the flag was removed while the pages were read", async () => {
    const batch = await fourTunes()
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    getOrgFeatureFlags.mockResolvedValue(new Set())
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ matched: 0, placed: 0 })
    expect(await matches()).toEqual([])
  })

  it("never touches pages a person moved to the staging area", async () => {
    const batch = await fourTunes()
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    await finishMusicPass(batch.batchId)
    const [page] = batch.unsorted
    const [lomond] = batch.sets
    expect(await setOf(page)).toBe(lomond.id)

    // A person moves the placed page out again, once the set has been
    // analyzed with it: it sits in a holder of its own.
    await connectTestDb().update(noteSets).set({ pipelineStatus: "done" }).where(eq(noteSets.id, lomond.id))
    const moved = await movePagesToStaging(ORG, lomond.id, [page])
    expect(await queueMusicPass(moved.batchId, ORG)).toEqual({ status: "skipped", reason: "pages a person moved" })
    // And the first batch has no unsorted page left to judge.
    expect(await queueMusicPass(batch.batchId, ORG)).toMatchObject({ status: "skipped" })
    // The set it was moved out of is not suggested for it.
    expect((await loadStagingArea(ORG)).suggestions).toEqual([])
  })

  it("places an unsorted page in a set of an earlier batch, with no staff width to go by", async () => {
    const earlier = await seedMusicBatch({ orgId: ORG, unsorted: [], sets: [{ title: "Loch Lomond", tunes: ["tune-b"] }], staffWidth: 0.6 })
    const batch = await seedMusicBatch({ orgId: ORG, unsorted: ["tune-a"], sets: [{ title: "Amazing Grace", tunes: ["tune-c"] }] })
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch, earlier)
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ matched: 1, placed: 1 })
    expect(await setOf(batch.unsorted[0])).toBe(earlier.sets[0].id)
  })

  it("moves a page that is in a set by scan order to the set its music clearly belongs to", async () => {
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: [],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b"] },
        { title: "Amazing Grace", tunes: ["tune-c", "tune-d"], untitled: ["tune-a"] },
      ],
    })
    const stray = batch.sets[1].fileIds[2]
    const queued = await queueMusicPass(batch.batchId, ORG)
    expect(queued).toMatchObject({ status: "queued", pages: 1 })
    await readWaitingPages(batch)
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ placed: 1, movedOut: 1, suggested: 0 })
    expect(await setOf(stray)).toBe(batch.sets[0].id)
    const [match] = await matches()
    expect(match).toMatchObject({ fileId: stray, noteSetId: batch.sets[0].id, nextNoteSetId: batch.sets[1].id })
    expect(match.placedAt).not.toBeNull()
  })

  it("leaves a page in its set when the set is approved, or a person placed the page", async () => {
    const spec = {
      orgId: ORG,
      unsorted: [] as [],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b" as const] },
        { title: "Amazing Grace", tunes: ["tune-c" as const, "tune-d" as const], untitled: ["tune-a" as const] },
      ],
    }
    const approved = await seedMusicBatch(spec)
    await connectTestDb()
      .update(files)
      .set({ pageApprovedAt: new Date() })
      .where(eq(files.noteSetId, approved.sets[1].id))
    await queueMusicPass(approved.batchId, ORG)
    await readWaitingPages(approved)
    expect(await finishMusicPass(approved.batchId)).toMatchObject({ placed: 0, movedOut: 0 })
    expect(await setOf(approved.sets[1].fileIds[2])).toBe(approved.sets[1].id)

    await resetDb()
    const placed = await seedMusicBatch(spec)
    const page = placed.sets[1].fileIds[2]
    await connectTestDb()
      .insert(manualActions)
      .values({ id: createId(), orgId: ORG, noteSetId: placed.sets[1].id, action: "move", fileIds: [page] })
    expect(await queueMusicPass(placed.batchId, ORG)).toEqual({ status: "skipped", reason: "no candidates" })
  })

  it("waits for the set's analysis before moving a page out of it", async () => {
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: [],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b"] },
        { title: "Amazing Grace", tunes: ["tune-c", "tune-d"], untitled: ["tune-a"], set: { pipelineStatus: "file_processing" } },
      ],
    })
    await connectTestDb().update(ingestBatchesTable).set({ groupedAt: new Date() }).where(eq(ingestBatchesTable.id, batch.batchId))
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ placed: 0, waiting: 1 })
    const jobs = await connectTestDb().select().from(omrJobs)
    expect(jobs.every((j) => j.scoredAt === null)).toBe(true)

    await connectTestDb().update(noteSets).set({ pipelineStatus: "done" }).where(eq(noteSets.id, batch.sets[1].id))
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ placed: 1, movedOut: 1, waiting: 0 })
    expect((await connectTestDb().select().from(omrJobs)).every((j) => j.scoredAt !== null)).toBe(true)
  })

  it("does not place a page between two sets of the batch that share music", async () => {
    const batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-a"],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-a"] },
        { title: "Amazing Grace", tunes: ["tune-b"] },
      ],
    })
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch)
    expect(await finishMusicPass(batch.batchId)).toMatchObject({ matched: 1, placed: 0, suggested: 1 })
    expect(await setOf(batch.unsorted[0])).toBe(batch.stagingId)
  })

  it("no longer shows a match stored under the level for a suggestion", async () => {
    const batch = await fourTunes()
    const [page] = batch.unsorted
    await connectTestDb().insert(musicMatches).values({ fileId: page, noteSetId: batch.sets[1].id, orgId: ORG, score: 10 })
    expect((await loadStagingArea(ORG)).suggestions).toEqual([])
    expect(await isMusicSuggestion(ORG, [page], batch.sets[1].id)).toBe(false)
  })

  it("the sweep starts the machine while pages wait, and judges a batch whose last answer never came", async () => {
    const batch = await fourTunes()
    await queueMusicPass(batch.batchId, ORG)
    startOmrMachine.mockClear()
    expect(await sweepMusicPass()).toEqual({ waiting: true })
    expect(startOmrMachine).toHaveBeenCalledTimes(1)

    await readWaitingPages(batch)
    // Read, not judged: too fresh for the sweep, then old enough.
    expect(await sweepMusicPass()).toEqual({ waiting: false })
    expect(await matches()).toEqual([])
    await connectTestDb().update(omrJobs).set({ createdAt: new Date(Date.now() - 10 * 60_000) })
    await sweepMusicPass()
    expect(await matches()).toHaveLength(1)
    expect(await setOf(batch.unsorted[0])).toBe(batch.sets[0].id)
  })
})
