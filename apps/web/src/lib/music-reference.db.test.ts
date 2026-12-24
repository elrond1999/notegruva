import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { eq, inArray } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { files, ingestBatches, manualActions, musicMatches, noteSets, omrJobs, stagingSuggestionDismissals } from "@/db/schema"
import { createId } from "@/lib/ids"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb } from "@/test/db"
import { readWaitingPages, seedMusicBatch, type SeededBatch, type Tune } from "@/test/music-batch"

vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck: vi.fn(), kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => undefined) }))
vi.mock("@/lib/reprocess", () => ({ rerunNoteSetPipeline: vi.fn() }))
const getOrgFeatureFlags = vi.fn(async (): Promise<ReadonlySet<string>> => new Set(["music"]))
vi.mock("@/lib/auth", () => ({ getOrgFeatureFlags }))
vi.mock("@/lib/omr-machine", () => ({ startOmrMachine: vi.fn(async () => "started" as const) }))

const { REFERENCE_BATCH, REFERENCE_MAX_WAITING, referenceOverview, requestMusicReference, requestMusicReferences, sweepMusicReferences } =
  await import("@/lib/music-reference")
const { finishMusicPass, queueMusicPass, sweepMusicPass } = await import("@/lib/music-pass")
const { queueOmrJobs } = await import("@/lib/omr-jobs")

const ORG = "org-a"
const VOICES = [
  { name: "flute", key: "C", voice: 1, group: "floyte" },
  { name: "clarinet", key: "Bb", voice: 1, group: "klarinett" },
  { name: "trumpet", key: "Bb", voice: 1, group: "kornett-trompet" },
]

const db = () => connectTestDb()
const setRow = async (id: string) => (await db().select().from(noteSets).where(eq(noteSets.id, id)))[0]
const setOf = async (fileId: string) => (await db().select({ id: files.noteSetId }).from(files).where(eq(files.id, fileId)))[0]?.id
const jobs = async () => (await db().select().from(omrJobs)).map((j) => j.fileId).sort()

describe.skipIf(!hasTestDb)("the music reference of a set", () => {
  let blobDir = ""
  beforeAll(async () => {
    connectTestDb()
    blobDir = await mkdtemp(join(tmpdir(), "notegruva-music-ref-"))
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
  })

  /** An analyzed set whose pages are, in order, a flute, a clarinet and a trumpet part. */
  async function seed(tunes: Tune[], unsorted: Tune[] = [], title = "Loch Lomond"): Promise<SeededBatch> {
    const batch = await seedMusicBatch({ orgId: ORG, unsorted, sets: [{ title, tunes }] })
    for (const [i, id] of batch.sets[0].fileIds.entries()) {
      await db()
        .update(files)
        .set({ pageCategory: "instrument", assignedInstrument: VOICES[i] })
        .where(eq(files.id, id))
    }
    await db()
      .update(files)
      .set({ cleanedBlobUrl: "local:///x" })
      .where(inArray(files.id, [...batch.tunes.keys()]))
    return batch
  }

  it("has two voices read, and keeps their pages when they match", async () => {
    const batch = await seed(["tune-a", "tune-b", "tune-c"])
    const [set] = batch.sets
    await requestMusicReference(set.id, ORG)
    expect((await setRow(set.id)).musicReferenceStep).toBe("pick")

    expect(await sweepMusicReferences()).toEqual({ waiting: true })
    expect(await jobs()).toEqual(set.fileIds.slice(0, 2).sort())
    expect((await db().select().from(omrJobs))[0].batchId).toBe(REFERENCE_BATCH)
    expect((await setRow(set.id)).musicReference).toBeNull()

    await readWaitingPages(batch)
    expect(await sweepMusicReferences()).toEqual({ waiting: false })
    const row = await setRow(set.id)
    expect([...(row.musicReference ?? [])].sort()).toEqual(set.fileIds.slice(0, 2).sort())
    expect(row.musicReferenceStep).toBeNull()
  })

  it("tries a third voice, and gives an empty reference when no two match", async () => {
    const batch = await seed(["tune-a", "tune-c", "tune-d"])
    const [set] = batch.sets
    await requestMusicReference(set.id, ORG)
    await sweepMusicReferences()
    await readWaitingPages(batch)
    await sweepMusicReferences()
    expect(await jobs()).toEqual([...set.fileIds].sort())
    await readWaitingPages(batch)
    expect(await sweepMusicReferences()).toEqual({ waiting: false })
    expect(await setRow(set.id)).toMatchObject({ musicReference: [], musicReferenceStep: null })
  })

  it("waits for a page that another pass queued", async () => {
    const batch = await seed(["tune-a", "tune-b"])
    const [set] = batch.sets
    await queueOmrJobs(batch.batchId, [set.fileIds[0]])
    await requestMusicReference(set.id, ORG)
    await sweepMusicReferences()
    await readWaitingPages(batch)
    await sweepMusicReferences()
    await readWaitingPages(batch)
    await sweepMusicReferences()
    expect((await setRow(set.id)).musicReference).toHaveLength(2)
  })

  it("queues nothing while the queue is full, and goes on when there is room", async () => {
    const full = await seed([], Array.from({ length: REFERENCE_MAX_WAITING }, () => "tune-d" as const))
    await queueOmrJobs(full.batchId, full.unsorted)
    const batch = await seed(["tune-a", "tune-b"])
    await requestMusicReference(batch.sets[0].id, ORG)
    expect(await sweepMusicReferences()).toEqual({ waiting: true })
    expect(await jobs()).toHaveLength(REFERENCE_MAX_WAITING)
    await db().update(omrJobs).set({ status: "failed" })
    await sweepMusicReferences()
    expect(await jobs()).toHaveLength(REFERENCE_MAX_WAITING + 2)
  })

  it("does nothing without the flag, and drops what was asked for when the flag is removed", async () => {
    const batch = await seed(["tune-a", "tune-b"])
    const [set] = batch.sets
    getOrgFeatureFlags.mockResolvedValue(new Set())
    await requestMusicReference(set.id, ORG)
    expect((await setRow(set.id)).musicReferenceStep).toBeNull()
    await requestMusicReferences([set.id])
    expect(await sweepMusicReferences()).toEqual({ waiting: false })
    expect(await jobs()).toEqual([])
  })

  it("leaves a set that is being analyzed again to ask when that is done", async () => {
    const batch = await seed(["tune-a", "tune-b"])
    const [set] = batch.sets
    await requestMusicReference(set.id, ORG)
    await db().update(noteSets).set({ pipelineStatus: "analyzing" }).where(eq(noteSets.id, set.id))
    expect(await sweepMusicReferences()).toEqual({ waiting: false })
    expect(await jobs()).toEqual([])
  })

  /** Sweep and read until nothing is left to do. */
  async function settle(...batches: [SeededBatch, ...SeededBatch[]]) {
    for (let i = 0; i < 6; i++) {
      const { waiting } = await sweepMusicReferences()
      if (!waiting) return
      await readWaitingPages(...batches)
    }
    throw new Error("the sweep never finished")
  }

  it("places a page that already waited when its set becomes sure", async () => {
    const batch = await seed(["tune-a", "tune-b"], ["tune-a", "tune-d"])
    const [set] = batch.sets
    await requestMusicReference(set.id, ORG)
    await settle(batch)
    expect(await setOf(batch.unsorted[0])).toBe(set.id)
    expect(await setOf(batch.unsorted[1])).toBe(batch.stagingId)
    const matches = await db().select().from(musicMatches)
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({ fileId: batch.unsorted[0], noteSetId: set.id })
    expect(matches[0].placedAt).not.toBeNull()
  })

  it("compares nothing again when a new analysis gives the same reference", async () => {
    const batch = await seed(["tune-a", "tune-b"])
    const [set] = batch.sets
    await requestMusicReference(set.id, ORG)
    await settle(batch)
    const later = await seed([], ["tune-a"], "unused")
    await requestMusicReference(set.id, ORG)
    await settle(batch, later)
    expect(await jobs()).toEqual([...set.fileIds].sort())
    expect(await setOf(later.unsorted[0])).toBe(later.stagingId)
  })

  it("still compares when the set is analyzed again before the comparison", async () => {
    const batch = await seed(["tune-a", "tune-b"], ["tune-a"])
    const [set] = batch.sets
    await requestMusicReference(set.id, ORG)
    await sweepMusicReferences()
    await readWaitingPages(batch)
    await sweepMusicReferences()
    expect((await setRow(set.id)).musicReferenceStep).toBe("compare")
    await requestMusicReference(set.id, ORG)
    await settle(batch)
    expect(await setOf(batch.unsorted[0])).toBe(set.id)
  })

  it("leaves pages a person put in the staging area or handled, and a set a person refused", async () => {
    const batch = await seed(["tune-a", "tune-b"], ["tune-a", "tune-a"])
    const moved = await seed([], ["tune-a"], "unused")
    await db().update(ingestBatches).set({ channel: "moved" }).where(eq(ingestBatches.id, moved.batchId))
    const [set] = batch.sets
    const [refused, handled] = batch.unsorted
    await db().insert(stagingSuggestionDismissals).values({ fileId: refused, noteSetId: set.id, orgId: ORG })
    await db()
      .insert(manualActions)
      .values({ id: createId(), orgId: ORG, noteSetId: set.id, action: "pages.move-to-staging", fileIds: [handled] })
    await requestMusicReference(set.id, ORG)
    await settle(batch, moved)
    expect(await db().select().from(musicMatches)).toEqual([])
    expect(await setOf(refused)).toBe(batch.stagingId)
    expect(await jobs()).toEqual([...set.fileIds, refused].sort())
  })

  it("lets a later batch match the reference pages of a set, also one that does not name the song", async () => {
    const earlier = await seed(["tune-c", "tune-d"])
    const [set] = earlier.sets
    // A page of the set that names nothing, vouched for by another voice.
    const extra = await seed([], ["tune-b"], "unused")
    await db().update(files).set({ noteSetId: set.id }).where(eq(files.id, extra.unsorted[0]))
    const batch = await seedMusicBatch({ orgId: ORG, unsorted: ["tune-a"], sets: [{ title: "Amazing Grace", tunes: ["tune-c", "tune-d"] }] })
    await db().update(noteSets).set({ musicReference: [extra.unsorted[0]] }).where(eq(noteSets.id, set.id))
    await queueOmrJobs(REFERENCE_BATCH, extra.unsorted)
    await queueMusicPass(batch.batchId, ORG)
    await readWaitingPages(batch, earlier, extra)
    await finishMusicPass(batch.batchId)
    const [match] = await db().select().from(musicMatches)
    expect(match).toMatchObject({ fileId: batch.unsorted[0], noteSetId: set.id })
  })

  it("makes no verdict of its own when the last reference page is read", async () => {
    const batch = await seed(["tune-a", "tune-b"], ["tune-a"])
    await requestMusicReference(batch.sets[0].id, ORG)
    await sweepMusicReferences()
    await readWaitingPages(batch)
    await db().update(omrJobs).set({ createdAt: new Date(Date.now() - 10 * 60_000) })
    await sweepMusicPass()
    expect(await db().select().from(musicMatches)).toEqual([])
    expect((await db().select().from(omrJobs)).every((j) => j.scoredAt !== null)).toBe(true)
  })

  it("counts where the org's sets are, without the holders of unsorted pages", async () => {
    const batch = await seed(["tune-a", "tune-b"], ["tune-d"])
    const [set] = batch.sets
    expect(await referenceOverview(ORG)).toEqual({ missing: [set.id], working: 0, sure: 0, unsure: 0 })
    await requestMusicReferences([set.id])
    expect(await referenceOverview(ORG)).toEqual({ missing: [], working: 1, sure: 0, unsure: 0 })
    await settle(batch)
    expect(await referenceOverview(ORG)).toEqual({ missing: [], working: 0, sure: 1, unsure: 0 })
  })

  it("is asked for by the operator command, and only with --execute", async () => {
    const { musicReference } = await import("@/ops/commands/music-reference")
    const org = "org_01TESTTESTTEST"
    const batch = await seed(["tune-a", "tune-b"])
    await db().update(noteSets).set({ orgId: org })
    await db().update(ingestBatches).set({ orgId: org })
    const lines: string[] = []
    const io = { log: (line = "") => void lines.push(line), error: () => undefined, env: {} }
    await musicReference.build(io).parseAsync(["--org", org], { from: "user" })
    expect(lines.join("\n")).toMatch(/pages to read for them\s+2 .*\nwould ask for a reference for 1 sets/)
    expect((await setRow(batch.sets[0].id)).musicReferenceStep).toBeNull()
    await musicReference.build(io).parseAsync(["--org", org, "--execute"], { from: "user" })
    expect((await setRow(batch.sets[0].id)).musicReferenceStep).toBe("pick")
  })
})
