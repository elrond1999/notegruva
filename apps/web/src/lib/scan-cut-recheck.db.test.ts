import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import { PDFDocument } from "pdf-lib"
import sharp from "sharp"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { files } from "../db/schema.js"

const sources = new Map<string, Buffer>()
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({
    read: async (id: string) => {
      const pdf = sources.get(id)
      if (!pdf) throw new Error("no such source")
      return pdf
    },
  }),
}))

const { clearScanCuts, recheckScanCuts } = await import("./scan-cut-recheck.js")

/** An A3 page of 1 pixel per 0.25 mm, with print starting `topMm` from the top. */
async function a3Scan(...tops: number[]): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (const topMm of tops) {
    const jpg = await sharp({ create: { width: 1188, height: 1680, channels: 3, background: "#ffffff" } })
      .composite([
        { input: { create: { width: 900, height: 200, channels: 3, background: "#000000" } }, left: 150, top: topMm * 4 },
      ])
      .jpeg({ quality: 100 })
      .toBuffer()
    const page = doc.addPage([842, 1191])
    page.drawImage(await doc.embedJpg(jpg), { x: 0, y: 0, width: 842, height: 1191 })
  }
  return Buffer.from(await doc.save())
}

describe.skipIf(!hasTestDb)("rechecking stored cut marks (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    sources.clear()
  })

  async function seedMarked(noteSetId: string, sourceId: string, page: number, sheet?: string) {
    const id = await seedFile({ noteSetId, sortOrder: page })
    await connectTestDb()
      .update(files)
      .set({ sourceId, sourcePageNumber: page, scanCut: { edge: "top", gap: 0.01, ...(sheet ? { sheet } : {}) } })
      .where(eq(files.id, id))
    return id
  }
  const markOf = async (id: string) =>
    (await connectTestDb().query.files.findFirst({ where: eq(files.id, id) }))?.scanCut

  it("finds the false marks, writes nothing, then removes them with their voices", async () => {
    const set = await seedNoteSet({ orgId: "org", title: "Scan" })
    sources.set("scan", await a3Scan(3, 5))
    const cut = await seedMarked(set, "scan", 1)
    const whole = await seedMarked(set, "scan", 2)
    const voice = await seedMarked(set, "scan", 2, whole)

    const found = await recheckScanCuts()
    expect(found).toEqual({ checked: 2, falseIds: [whole], failed: [] })
    expect(await markOf(whole)).not.toBeNull()

    expect(await clearScanCuts(found.falseIds)).toBe(2)
    expect(await markOf(whole)).toBeNull()
    expect(await markOf(voice)).toBeNull()
    expect(await markOf(cut)).toMatchObject({ edge: "top" })
  })

  it("keeps the mark of a page it can not read", async () => {
    const set = await seedNoteSet({ orgId: "org", title: "Scan" })
    const id = await seedMarked(set, "gone", 1)

    expect(await recheckScanCuts()).toEqual({ checked: 0, falseIds: [], failed: [{ id, reason: "no such source" }] })
  })
})
