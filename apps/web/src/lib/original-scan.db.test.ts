import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import sharp from "sharp"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, ingestBatchDocuments, ingestBatches } from "../db/schema.js"
import type { BlobStorage } from "../lib/storage/types.js"
import { hasLiveOriginal, keepOriginalIfDue, ORIGINAL_KEEP_MS, sweepExpiredOriginals } from "./original-scan.js"

const PAGE = Buffer.from("the page as it came in")

function fakeStorage() {
  const upload = vi.fn(async (id: string, category: string) => `mem://${category}/${id}`)
  return { upload, storage: { upload } as unknown as BlobStorage }
}

async function seedPageFrom(channel: string): Promise<string> {
  const db = connectTestDb()
  const noteSetId = await seedNoteSet()
  const fileId = await seedFile({ noteSetId, status: "processing" })
  await db.insert(ingestBatches).values({
    id: `batch-${fileId}`,
    orgId: "org",
    channel,
    quietAt: new Date(),
    stagingNoteSetId: noteSetId,
  })
  await db
    .insert(ingestBatchDocuments)
    .values({ id: `doc-${fileId}`, batchId: `batch-${fileId}`, name: "scan.pdf", sortStart: 0 })
  await db.update(files).set({ batchDocumentId: `doc-${fileId}` }).where(eq(files.id, fileId))
  return fileId
}

async function expiryOf(fileId: string): Promise<Date | null> {
  const [row] = await connectTestDb()
    .select({ at: files.originalExpiresAt })
    .from(files)
    .where(eq(files.id, fileId))
  return row.at
}

describe("hasLiveOriginal", () => {
  const now = new Date("2026-11-05T12:00:00Z")

  it("is true only before the expiry", () => {
    expect(hasLiveOriginal(new Date("2026-11-05T12:00:01Z"), now)).toBe(true)
    expect(hasLiveOriginal(now, now)).toBe(false)
    expect(hasLiveOriginal(new Date("2026-11-04T00:00:00Z"), now)).toBe(false)
    expect(hasLiveOriginal(null, now)).toBe(false)
  })
})

describe("sweepExpiredOriginals", () => {
  it("deletes what is past the keep time, and lists at most once an hour", async () => {
    const deleteOlderThan = vi.fn(async () => 2)
    const storage = { deleteOlderThan } as unknown as BlobStorage
    const start = new Date("2026-11-05T12:00:00Z")

    expect(await sweepExpiredOriginals(start, storage)).toBe(2)
    expect(deleteOlderThan).toHaveBeenCalledWith("original", new Date(start.getTime() - ORIGINAL_KEEP_MS))

    expect(await sweepExpiredOriginals(new Date(start.getTime() + 59 * 60_000), storage)).toBe(0)
    expect(deleteOlderThan).toHaveBeenCalledTimes(1)

    await sweepExpiredOriginals(new Date(start.getTime() + 60 * 60_000), storage)
    expect(deleteOlderThan).toHaveBeenCalledTimes(2)
  })

  it("survives a failing store", async () => {
    const storage = {
      deleteOlderThan: vi.fn(async () => {
        throw new Error("S3 is down")
      }),
    } as unknown as BlobStorage
    expect(await sweepExpiredOriginals(new Date("2026-12-01T00:00:00Z"), storage)).toBe(0)
  })
})

describe.skipIf(!hasTestDb)("keepOriginalIfDue (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it.each(["upload", "sftp", "email"])("keeps a page from %s for the keep time", async (channel) => {
    const fileId = await seedPageFrom(channel)
    const { upload, storage } = fakeStorage()
    const before = Date.now()

    expect(await keepOriginalIfDue(fileId, PAGE, storage)).toBe(PAGE)

    expect(upload).toHaveBeenCalledWith(fileId, "original", PAGE)
    const expiry = await expiryOf(fileId)
    expect(expiry?.getTime()).toBeGreaterThanOrEqual(before + ORIGINAL_KEEP_MS)
    expect(expiry?.getTime()).toBeLessThanOrEqual(Date.now() + ORIGINAL_KEEP_MS)
  })

  it("keeps a page outside any batch: a browser upload into an existing set", async () => {
    const fileId = await seedFile({ noteSetId: await seedNoteSet(), status: "processing" })
    const { upload, storage } = fakeStorage()
    expect(await keepOriginalIfDue(fileId, PAGE, storage)).toBe(PAGE)
    expect(upload).toHaveBeenCalledWith(fileId, "original", PAGE)
    expect(await expiryOf(fileId)).not.toBeNull()
  })

  it("returns the PNG it stored for a TIFF, so slices need not convert it again", async () => {
    const fileId = await seedFile({ noteSetId: await seedNoteSet(), status: "processing" })
    const { upload, storage } = fakeStorage()
    const tiff = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).tiff().toBuffer()

    const stored = await keepOriginalIfDue(fileId, tiff, storage)

    expect(stored).not.toBeNull()
    expect((await sharp(stored as Buffer).metadata()).format).toBe("png")
    expect(upload).toHaveBeenCalledWith(fileId, "original", stored)
  })

  it("leaves an existing original alone when the page is claimed again", async () => {
    const fileId = await seedPageFrom("sftp")
    const { upload, storage } = fakeStorage()
    await keepOriginalIfDue(fileId, PAGE, storage)
    const firstExpiry = await expiryOf(fileId)

    expect(await keepOriginalIfDue(fileId, Buffer.from("already cleaned"), storage)).toBeNull()

    expect(upload).toHaveBeenCalledTimes(1)
    expect(await expiryOf(fileId)).toEqual(firstExpiry)
  })

  it("does not throw or mark the row when the upload fails", async () => {
    const fileId = await seedPageFrom("email")
    const storage = {
      upload: vi.fn(async () => {
        throw new Error("S3 is down")
      }),
    } as unknown as BlobStorage

    expect(await keepOriginalIfDue(fileId, PAGE, storage)).toBeNull()
    expect(await expiryOf(fileId)).toBeNull()
  })
})
