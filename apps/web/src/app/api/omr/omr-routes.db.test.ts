import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { files, musicMatches, omrJobs, stageTimings } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb } from "@/test/db"
import { seedMusicBatch, tuneFacts, type SeededBatch } from "@/test/music-batch"
import { resetMetricsSink, setMetricsSink } from "@notegruva/telemetry"

vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck: vi.fn(), kickProcessing: vi.fn() }))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: vi.fn(async () => undefined) }))
vi.mock("@/lib/reprocess", () => ({ rerunNoteSetPipeline: vi.fn() }))
vi.mock("@/lib/auth", () => ({ getOrgFeatureFlags: vi.fn(async () => new Set(["music"])) }))
vi.mock("@/lib/omr-machine", () => ({ startOmrMachine: vi.fn(async () => "started" as const) }))

const { POST: claim } = await import("@/app/api/omr/claim/route")
const { GET: page } = await import("@/app/api/omr/page/route")
const { POST: result } = await import("@/app/api/omr/result/route")
const { POST: stopped } = await import("@/app/api/omr/stopped/route")
const { queueMusicPass } = await import("@/lib/music-pass")
const { DbMetricsSink } = await import("@/lib/metrics/db-sink")

const SECRET = "s3cret"
const ORG = "org-a"
const MACHINE = { id: "m1", group: "something-else", region: "arn", cpus: 2, memoryMb: 4096 }

function call(path: string, body?: unknown, token: string | null = SECRET): Request {
  return new Request(`http://app.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

describe.skipIf(!hasTestDb)("/api/omr", () => {
  let blobDir = ""
  let batch: SeededBatch
  const sink = new DbMetricsSink()
  const timings = async (stage: string) => {
    await sink.flush()
    return connectTestDb().select().from(stageTimings).where(eq(stageTimings.stage, stage))
  }

  beforeAll(async () => {
    connectTestDb()
    blobDir = await mkdtemp(join(tmpdir(), "notegruva-omr-routes-"))
    process.env.LOCAL_BLOB_DIR = blobDir
    process.env.BLOB_PATH_PREFIX = "test"
    setMetricsSink(sink)
  })
  afterAll(async () => {
    resetMetricsSink()
    await disconnectTestDb()
    await rm(blobDir, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await resetDb()
    process.env.OMR_SECRET = SECRET
    batch = await seedMusicBatch({
      orgId: ORG,
      unsorted: ["tune-a"],
      sets: [
        { title: "Loch Lomond", tunes: ["tune-b"] },
        { title: "Amazing Grace", tunes: ["tune-c"] },
        { title: "Scarborough Fair", tunes: ["tune-d"] },
      ],
    })
    // Every page has a cleaned image in storage (any bytes will do here).
    for (const fileId of batch.tunes.keys()) {
      const url = await getStorage("local").upload(fileId, "cleaned", Buffer.from(`image of ${fileId}`))
      await connectTestDb().update(files).set({ cleanedBlobUrl: url }).where(eq(files.id, fileId))
    }
  })

  it("is not there without a secret, and refuses a wrong one", async () => {
    expect((await claim(call("/api/omr/claim", {}, "wrong"))).status).toBe(401)
    expect((await claim(call("/api/omr/claim", {}, null))).status).toBe(401)
    expect((await page(call(`/api/omr/page?file=${batch.unsorted[0]}`, undefined, "wrong"))).status).toBe(401)
    delete process.env.OMR_SECRET
    for (const response of [
      await claim(call("/api/omr/claim", {})),
      await page(call(`/api/omr/page?file=${batch.unsorted[0]}`)),
      await result(call("/api/omr/result", { fileId: batch.unsorted[0] })),
      await stopped(call("/api/omr/stopped", { uptimeMs: 1000 })),
    ]) {
      expect(response.status).toBe(404)
    }
  })

  it("answers no job when nothing waits", async () => {
    expect(await (await claim(call("/api/omr/claim", {}))).json()).toEqual({ job: null })
  })

  it("serves a page only while the service has it claimed", async () => {
    const [fileId] = batch.unsorted
    expect((await page(call(`/api/omr/page?file=${fileId}`))).status).toBe(404)
    expect((await page(call("/api/omr/page"))).status).toBe(404)
    await queueMusicPass(batch.batchId, ORG)
    expect((await page(call(`/api/omr/page?file=${fileId}`))).status).toBe(404) // queued, not claimed

    const { job } = (await (await claim(call("/api/omr/claim", {}))).json()) as { job: { fileId: string; image: string } }
    expect(job.image).toBe(`/api/omr/page?file=${job.fileId}`)
    const image = await page(call(job.image))
    expect(image.status).toBe(200)
    expect(Buffer.from(await image.arrayBuffer()).toString()).toBe(`image of ${job.fileId}`)

    await result(call("/api/omr/result", { fileId: job.fileId, bars: tuneFacts(batch.tunes.get(job.fileId) ?? "tune-a"), durationMs: 1 }))
    expect((await page(call(job.image))).status).toBe(404)
  })

  it("reads a batch end to end: claims, answers, cost rows, and the page is placed after the last answer", async () => {
    await queueMusicPass(batch.batchId, ORG)
    let answered = 0
    for (;;) {
      const { job } = (await (await claim(call("/api/omr/claim", {}))).json()) as { job: { fileId: string } | null }
      if (job === null) break
      const tune = batch.tunes.get(job.fileId)
      if (tune === undefined) throw new Error("a page outside the batch was handed out")
      const response = await result(
        call("/api/omr/result", { fileId: job.fileId, bars: tuneFacts(tune), durationMs: 20_000, machine: MACHINE }),
      )
      expect(await response.json()).toEqual({ ok: true, stored: true })
      answered++
      // No verdict before the last page is answered.
      if (answered < 4) expect(await connectTestDb().select().from(musicMatches)).toEqual([])
    }
    expect(answered).toBe(4)
    const [match] = await connectTestDb().select().from(musicMatches)
    expect(match).toMatchObject({ fileId: batch.unsorted[0], noteSetId: batch.sets[0].id })
    expect(match.placedAt).not.toBeNull()

    const rows = await timings("omr.page")
    expect(rows).toHaveLength(4)
    expect(rows.every((r) => r.durationMs === 20_000 && r.success)).toBe(true)
    // The group is ours to say, whatever the service sends.
    expect(rows.map((r) => (r.detail as { machine: { group: string } }).machine.group)).toEqual(["omr", "omr", "omr", "omr"])
    expect(rows.map((r) => r.fileId).sort()).toEqual([...batch.tunes.keys()].sort())
  })

  it("takes a failure by name, stores nothing, and goes on without that page", async () => {
    await queueMusicPass(batch.batchId, ORG)
    const { job } = (await (await claim(call("/api/omr/claim", {}))).json()) as { job: { fileId: string } }
    const response = await result(
      call("/api/omr/result", { fileId: job.fileId, error: "a long message that could quote the page", durationMs: 5 }),
    )
    expect(await response.json()).toEqual({ ok: true, stored: false })
    const [row] = await connectTestDb().select().from(omrJobs).where(eq(omrJobs.fileId, job.fileId))
    expect(row).toMatchObject({ status: "failed", error: "unknown" })
    expect((await timings("omr.page"))[0]).toMatchObject({ success: false })
  })

  it("refuses bar facts that are not bar facts, and an answer for a page it never handed out", async () => {
    await queueMusicPass(batch.batchId, ORG)
    expect((await result(call("/api/omr/result", { fileId: batch.unsorted[0], bars: tuneFacts("tune-a") }))).status).toBe(409)
    expect((await result(call("/api/omr/result", {}))).status).toBe(400)
    const { job } = (await (await claim(call("/api/omr/claim", {}))).json()) as { job: { fileId: string } }
    const response = await result(call("/api/omr/result", { fileId: job.fileId, bars: { version: 1, bars: [{ rhythm: 7 }] } }))
    expect(await response.json()).toEqual({ ok: true, stored: false })
    const [row] = await connectTestDb().select().from(omrJobs).where(eq(omrJobs.fileId, job.fileId))
    expect(row).toMatchObject({ status: "failed", error: "bad_bar_facts" })
    // A second answer for the same page changes nothing.
    expect((await result(call("/api/omr/result", { fileId: job.fileId, bars: tuneFacts("tune-a") }))).status).toBe(409)
  })

  it("writes the machine's life when it stops", async () => {
    expect((await stopped(call("/api/omr/stopped", {}))).status).toBe(400)
    const response = await stopped(
      call("/api/omr/stopped", { uptimeMs: 300_000, pagesRead: 12, stopReason: "idle", machine: MACHINE }),
    )
    expect(response.status).toBe(200)
    const [life] = await timings("machine.life")
    expect(life.durationMs).toBe(300_000)
    expect(life.detail).toMatchObject({
      machine: { id: "m1", group: "omr", cpus: 2, memoryMb: 4096 },
      pagesProcessed: 12,
      stopReason: "idle",
    })
  })
})
