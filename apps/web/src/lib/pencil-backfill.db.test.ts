import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import sharp from "sharp"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { files } from "../db/schema.js"

let raw: Buffer
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({
    read: async (id: string) => {
      if (id.startsWith("missing")) throw new Error("no such blob")
      return raw
    },
  }),
}))

const { backfillPencils, pagesWithoutPencil } = await import("./pencil-backfill.js")

describe.skipIf(!hasTestDb)("pencil measure backfill (DB integration)", () => {
  beforeAll(async () => {
    connectTestDb()
    // A blank page with one long light grey stroke across it: pencil.
    const w = 400
    const h = 500
    const gray = Buffer.alloc(w * h, 250)
    for (let i = 0; i < 200; i++) {
      gray[(100 + i) * w + 100 + i] = 160
      gray[(100 + i) * w + 101 + i] = 160
    }
    raw = await sharp(gray, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  const seedPage = async (noteSetId: string, set: Partial<typeof files.$inferInsert>) => {
    const id = await seedFile({ noteSetId })
    await connectTestDb().update(files).set(set).where(eq(files.id, id))
    return id
  }
  const pencilOf = async (id: string) =>
    (await connectTestDb().query.files.findFirst({ where: eq(files.id, id) }))?.pencilMarks

  it("measures only pages with a raw image and no measure, and only of the sets asked for", async () => {
    const set = await seedNoteSet()
    const other = await seedNoteSet()
    const todo = await seedPage(set, { rawBlobUrl: "https://bucket.test/raw/a.png" })
    const done = await seedPage(set, { rawBlobUrl: "https://bucket.test/raw/b.png", pencilMarks: 7 })
    await seedPage(set, { rawBlobUrl: null })
    const elsewhere = await seedPage(other, { rawBlobUrl: "https://bucket.test/raw/c.png" })

    const pages = await pagesWithoutPencil({ noteSetIds: [set] })
    expect(pages.map((p) => p.id)).toEqual([todo])

    const result = await backfillPencils(pages, { concurrency: 2 })
    expect(result).toMatchObject({ measured: 1, withPencil: 1, failed: [] })
    expect(await pencilOf(todo)).toBeGreaterThan(300)
    expect(await pencilOf(done)).toBe(7)
    expect(await pencilOf(elsewhere)).toBeNull()
    expect((await pagesWithoutPencil({ noteSetIds: [set] })).length).toBe(0)
  })

  it("reports a page it cannot read and leaves it for the next run", async () => {
    const result = await backfillPencils([{ id: "missing-1", storageMode: "remote" }], { concurrency: 1 })
    expect(result.failed).toEqual([{ id: "missing-1", reason: "no such blob" }])
  })
})
