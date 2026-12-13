import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import sharp from "sharp"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { files } from "../db/schema.js"
import { readWebpSize } from "./image-edit-upload.js"

const uploads = new Map<string, Buffer>()
let cleaned: Buffer
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({
    read: async () => cleaned,
    upload: async (id: string, category: string, buffer: Buffer) => {
      uploads.set(`${category}/${id}`, buffer)
      return `https://bucket.test/${category}/${id}.webp`
    },
  }),
}))

const { backfillDisplays, pagesWithoutDisplay, backfillDisplay } = await import("./display-backfill.js")

describe.skipIf(!hasTestDb)("display image backfill (DB integration)", () => {
  beforeAll(async () => {
    connectTestDb()
    cleaned = await sharp({ create: { width: 3474, height: 4660, channels: 3, background: "#fbfaf7" } }).png().toBuffer()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    uploads.clear()
  })

  async function seedPage(noteSetId: string, set: Partial<typeof files.$inferInsert>) {
    const id = await seedFile({ noteSetId })
    await connectTestDb()
      .update(files)
      .set({ updatedAt: new Date("2026-12-01T10:00:00Z"), ...set })
      .where(eq(files.id, id))
    return id
  }
  const row = async (id: string) => connectTestDb().query.files.findFirst({ where: eq(files.id, id) })

  it("lists only pages with a cleaned image and no display image, and fills them", async () => {
    const set = await seedNoteSet()
    const todo = await seedPage(set, { cleanedBlobUrl: "https://bucket.test/cleaned/a.png" })
    const done = await seedPage(set, {
      cleanedBlobUrl: "https://bucket.test/cleaned/b.png",
      displayBlobUrl: "https://bucket.test/display/b.webp",
    })
    await seedPage(set, { cleanedBlobUrl: null })

    const pages = await pagesWithoutDisplay()
    expect(pages.map((p) => p.id)).toEqual([todo])

    const result = await backfillDisplays(pages, { concurrency: 2 })
    expect(result).toMatchObject({ stored: 1, failed: [] })
    expect((await row(todo))?.displayBlobUrl).toBe(`https://bucket.test/display/${todo}.webp`)
    expect((await row(done))?.displayBlobUrl).toBe("https://bucket.test/display/b.webp")
    expect(readWebpSize(uploads.get(`display/${todo}`)!)).toEqual({ width: 1600, height: 2146 })
    // Run again: nothing left.
    expect(await pagesWithoutDisplay()).toEqual([])
  })

  it("does not record an image made from a page that changed meanwhile, and redoes it", async () => {
    const set = await seedNoteSet()
    const id = await seedPage(set, { cleanedBlobUrl: "https://bucket.test/cleaned/a.png" })
    const [listed] = await pagesWithoutDisplay()
    // The worker read the page again after it was listed.
    await connectTestDb().update(files).set({ updatedAt: new Date("2026-12-02T10:00:00Z") }).where(eq(files.id, id))

    expect((await backfillDisplay(listed)).outcome).toBe("changed")
    expect((await row(id))?.displayBlobUrl).toBeNull()

    const result = await backfillDisplays([listed], { concurrency: 1 })
    expect(result.stored).toBe(1)
    expect((await row(id))?.displayBlobUrl).toBe(`https://bucket.test/display/${id}.webp`)
  })

  it("honours a limit for a trial run", async () => {
    const set = await seedNoteSet()
    for (let i = 0; i < 3; i++) await seedPage(set, { cleanedBlobUrl: `https://bucket.test/cleaned/${i}.png` })
    expect(await pagesWithoutDisplay(2)).toHaveLength(2)
  })
})
