import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import { PDFDocument } from "pdf-lib"
import sharp from "sharp"
import { files } from "@/db/schema"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "@/test/db"
import { GET } from "@/app/api/notesett/[id]/download/route"
import { readZip } from "./external/zip"

const read = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth", () => ({ getOrgId: async () => "test-org" }))
vi.mock("@/lib/storage", () => ({ getStorage: () => ({ read }) }))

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
    read.mockReset().mockResolvedValue(await sharp({
      create: { width: 20, height: 30, channels: 3, background: "white" },
    }).png().toBuffer())
  })
  afterAll(disconnectTestDb)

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
    const pdf = await get(id, "pdf")
    expect(pdf.headers.get("Content-Disposition")).toContain("Bl%C3%A5.pdf")
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBe(4)
    expect(read.mock.calls).toEqual([cover, first, last, other].map(key => [key, "cleaned"]))

    read.mockClear()
    const single = await get(id, "part&part=" + first)
    expect((await PDFDocument.load(await single.arrayBuffer())).getPageCount()).toBe(2)
    expect(read.mock.calls).toEqual([[first, "cleaned"], [last, "cleaned"]])

    const zip = readZip(Buffer.from(await (await get(id, "zip")).arrayBuffer()))
    expect([...zip.keys()]).toEqual(["1 - Forside.pdf", "2 - Første solo.pdf", "3 - Ufordelte sider.pdf"])
    expect((await PDFDocument.load(zip.get("2 - Første solo.pdf")!)).getPageCount()).toBe(2)
  })

  it("rejects other organizations and foreign part IDs before reading storage", async () => {
    const foreign = await seedNoteSet({ orgId: "other" })
    const part = await page(foreign, 1, { pageCategory: "cover" })
    const own = await seedNoteSet()
    await page(own, 1, { pageCategory: "cover" })
    expect((await get(foreign, "pdf")).status).toBe(404)
    expect((await get(own, "part&part=" + part)).status).toBe(404)
    expect(read).not.toHaveBeenCalled()
  })
})
