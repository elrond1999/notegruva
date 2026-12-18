import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import { PDFDocument } from "pdf-lib"
import sharp from "sharp"
import { files } from "@/db/schema"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "@/test/db"
import { runExport, sweepExports } from "./download-worker"
import { GET, POST } from "@/app/api/notesett/[id]/download/route"
import { readZip } from "./external/zip"

const poke = vi.hoisted(() => vi.fn(async () => {}))
const afterWork = vi.hoisted(() => [] as Array<() => Promise<void>>)
vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => afterWork.push(work) }))
vi.mock("@/lib/ephemeral-workers", () => ({
  ephemeralWorkerMode: () => true,
  getEphemeralFleet: () => ({ poke }),
}))
const read = vi.hoisted(() => vi.fn())
const readHead = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth", () => ({ getOrgId: async () => "test-org" }))
const output = new Map<string, Buffer>()
const remove = vi.fn()
vi.mock("@/lib/ingest-fanout", () => ({ getFanoutUrl: () => "http://worker", warmWorkers: vi.fn() }))
vi.mock("@/lib/fleet-scale", () => ({ getFleetScaler: () => null }))
vi.mock("@/lib/storage", () => ({
  getDefaultStorageMode: () => "local",
  getStorage: () => ({
    read, readHead, deleteOlderThan: remove, getUrl: (key: string) => key,
    upload: async (key: string, category: string, data: Buffer) => {
      expect(category).toBe("download")
      output.set(key, data)
      return key
    },
    serveBytes: async (key: string) => new Response(new Uint8Array(output.get(key)!)),
  }),
}))

function queue(id: string, format: string) {
  return POST(new Request("https://example.org/download?format=" + format, {
    method: "POST", headers: { "X-Notegruva-Download": "1" },
  }), { params: Promise.resolve({ id }) })
}

async function prepare(id: string, format: string) {
  const result = await queue(id, format)
  expect(result.status).toBe(202)
  const { job } = await result.json()
  expect((await get(id, "status&job=" + job)).status).toBe(202)
  expect(await runExport()).toBe(true)
  return get(id, "status&job=" + job + "&file=1")
}

function get(id: string, format: string) {
  return GET(new Request("https://example.org/download?format=" + format), { params: Promise.resolve({ id }) })
}

async function page(noteSetId: string, sortOrder: number, fields: Partial<typeof files.$inferInsert>) {
  const id = await seedFile({ noteSetId, sortOrder, status: "done", cleanedBlobUrl: "cleaned" })
  await connectTestDb().update(files).set(fields).where(eq(files.id, id))
  return id
}

describe.skipIf(!hasTestDb)("notesett download", () => {
  beforeEach(async () => {
    await resetDb()
    output.clear()
    afterWork.length = 0
    poke.mockClear()
    remove.mockClear()
    const png = await sharp({
      create: { width: 20, height: 30, channels: 3, background: "white" },
    }).png().toBuffer()
    read.mockReset().mockResolvedValue(png)
    readHead.mockReset().mockResolvedValue(png)
  })
  afterAll(disconnectTestDb)

  it("wakes a temporary worker on order and retries unclaimed orders on sweep", async () => {
    const id = await seedNoteSet()
    await page(id, 0, { pageCategory: "cover" })
    await page(id, 1, { pageCategory: "overview" })
    await page(id, 2, { pageCategory: "instrument" })
    expect((await queue(id, "pdf")).status).toBe(202)
    expect(poke).toHaveBeenCalledExactlyOnceWith({ warm: true })
    await sweepExports()
    expect(poke).toHaveBeenCalledTimes(2)
    await runExport()
    await sweepExports()
    expect(poke).toHaveBeenCalledTimes(2)
  })

  it("prepares a small part after responding without waking a temporary worker", async () => {
    const id = await seedNoteSet()
    const part = await page(id, 0, { pageCategory: "cover" })
    await page(id, 1, { pageCategory: "cover" })
    const order = await queue(id, "part&part=" + part)
    expect(order.status).toBe(202)
    const { job } = await order.json()
    expect(await (await queue(id, "part&part=" + part)).json()).toEqual({ job })
    expect(afterWork).toHaveLength(1)
    expect(readHead).not.toHaveBeenCalled()
    await afterWork[0]()
    const pdf = await get(id, "status&job=" + job + "&file=1")
    expect(pdf.status).toBe(200)
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBe(2)
    expect(readHead).toHaveBeenCalledTimes(2)
    expect(read).not.toHaveBeenCalled()
    expect(poke).not.toHaveBeenCalled()
  })

  it("returns a small export to the worker queue when its web attempt exceeds the size limit", async () => {
    const id = await seedNoteSet()
    const part = await page(id, 0, { pageCategory: "cover" })
    readHead.mockImplementationOnce(async (_id, _category, bytes) => Buffer.alloc(bytes))
    const { job } = await (await queue(id, "part&part=" + part)).json()
    await afterWork[0]()
    const status = await get(id, "status&job=" + job)
    expect(status.status).toBe(202)
    expect(await status.json()).toEqual({ status: "pending" })
    expect(output.size).toBe(0)
    expect(poke).toHaveBeenCalledExactlyOnceWith({ warm: true })
    expect(await runExport()).toBe(true)
    expect((await get(id, "status&job=" + job)).status).toBe(200)
  })

  it("sends another download to a worker while the web process prepares a small PDF", async () => {
    const first = await seedNoteSet()
    await page(first, 0, { pageCategory: "cover" })
    const second = await seedNoteSet()
    await page(second, 0, { pageCategory: "cover" })
    let markReading!: () => void
    let finish!: () => void
    const reading = new Promise<void>(resolve => { markReading = resolve })
    const finished = new Promise<void>(resolve => { finish = resolve })
    readHead.mockImplementationOnce(async (...args) => {
      markReading()
      await finished
      return read(...args)
    })
    await queue(first, "pdf")
    const { job: otherJob } = await (await queue(second, "pdf")).json()
    const firstExport = afterWork[0]()
    await reading
    try {
      await afterWork[1]()
      expect(readHead).toHaveBeenCalledTimes(1)
      expect(poke).toHaveBeenCalledExactlyOnceWith({ warm: true })
      expect(await (await get(second, "status&job=" + otherJob)).json()).toEqual({ status: "pending" })
    } finally {
      finish()
      await firstExport
    }
  })

  it("lists only active parts and exports cleaned pages in part order before approval", async () => {
    const id = await seedNoteSet({ title: "Blå", voiceNames: { "clarinet|Bb|1|": "Første / solo" } })
    const voice = {
      pageCategory: "instrument" as const,
      assignedInstrument: { name: "clarinet", group: "clarinet", key: "Bb", voice: 1 },
    }
    // The second printed page was scanned before the first.
    const last = await page(id, 0, { ...voice, cleanAnalysis: { pageOrder: { page: 2 } } })
    const first = await page(id, 2, voice)
    const cover = await page(id, 5, { pageCategory: "cover" })
    const other = await page(id, 1, { pageCategory: null })
    await page(id, 6, { ignoredAt: new Date() })
    await page(id, 7, { duplicateOfId: first })
    await seedFile({ noteSetId: id })
    expect(await (await get(id, "list")).json()).toEqual({
      omitted: 1,
      parts: [
        { id: cover, name: "Forside", count: 1 },
        { id: first, name: "Første solo", count: 2 },
        { id: other, name: "Ufordelte sider", count: 1 },
      ],
    })
    expect(read).not.toHaveBeenCalled()
    const pdf = await prepare(id, "pdf")
    expect(pdf.headers.get("Content-Disposition")).toContain("Bl%C3%A5.pdf")
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBe(4)
    expect(read.mock.calls).toEqual([cover, first, last, other].map(key => [key, "cleaned"]))

    read.mockClear()
    const single = await prepare(id, "part&part=" + first)
    expect((await PDFDocument.load(await single.arrayBuffer())).getPageCount()).toBe(2)
    expect(read.mock.calls).toEqual([[first, "cleaned"], [last, "cleaned"]])

    const zip = readZip(Buffer.from(await (await prepare(id, "zip")).arrayBuffer()))
    expect([...zip.keys()]).toEqual(["1 - Forside.pdf", "2 - Første solo.pdf", "3 - Ufordelte sider.pdf"])
    expect((await PDFDocument.load(zip.get("2 - Første solo.pdf")!)).getPageCount()).toBe(2)
  })

  it("rejects other organizations and foreign part IDs before reading storage", async () => {
    const foreign = await seedNoteSet({ orgId: "other" })
    const part = await page(foreign, 1, { pageCategory: "cover" })
    const own = await seedNoteSet()
    await page(own, 1, { pageCategory: "cover" })
    expect((await queue(foreign, "pdf")).status).toBe(404)
    expect((await queue(own, "part&part=" + part)).status).toBe(404)
    expect(read).not.toHaveBeenCalled()
  })

  it("claims once, binds the result to its set and expires it", async () => {
    const id = await seedNoteSet()
    const other = await seedNoteSet({ orgId: "other" })
    await page(id, 0, { pageCategory: "cover" })
    const { job } = await (await queue(id, "pdf")).json()
    expect(await (await queue(id, "pdf")).json()).toEqual({ job })
    const key = "status&job=" + job
    expect((await Promise.all([runExport(), runExport()])).filter(Boolean)).toHaveLength(1)
    expect(read).toHaveBeenCalledTimes(1)
    expect((await get(other, key + "&file=1")).status).toBe(404)
    expect((await get(id, key)).status).toBe(200)
    expect((await get(id, key + "&file=1")).headers.get("Cache-Control")).toBe("private, no-store")
    await sweepExports(new Date(Date.now() + 3600000))
    expect(remove).toHaveBeenCalledWith("download", expect.any(Date))
    expect((await get(id, key)).status).toBe(404)
  })

  it("refuses a stale result during assembly and after completion", async () => {
    const id = await seedNoteSet()
    const file = await page(id, 0, { pageCategory: "cover" })
    const edit = (sortOrder: number) => connectTestDb().update(files).set({ sortOrder, updatedAt: new Date() }).where(eq(files.id, file))
    const png = await sharp({ create: { width: 5, height: 5, channels: 3, background: "white" } }).png().toBuffer()
    read.mockImplementationOnce(async () => { await edit(1); return png })
    expect((await prepare(id, "pdf")).status).toBe(409)
    expect(output.size).toBe(0)
    const { job } = await (await queue(id, "pdf")).json()
    await runExport()
    await edit(2)
    expect((await get(id, "status&job=" + job + "&file=1")).status).toBe(409)
  })

  it("never publishes a partial file when a page is unavailable", async () => {
    const id = await seedNoteSet()
    expect((await queue(id, "pdf")).status).toBe(404)
    await page(id, 0, { pageCategory: "cover" })
    await page(id, 1, { pageCategory: "overview" })
    read.mockRejectedValueOnce(new Error("missing image"))
    expect((await prepare(id, "pdf")).status).toBe(409)
    expect(output.size).toBe(0)
  })
})
