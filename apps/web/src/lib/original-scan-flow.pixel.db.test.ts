import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { eq } from "drizzle-orm"
import { PDFDocument } from "pdf-lib"
import sharp from "sharp"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb } from "../test/db.js"
import { files } from "../db/schema.js"
import { hasFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

// A scan's whole way through: batch intake, the real worker (orient, clean, OCR)
// on real local blobs, then the image route and the sweep. Only the things that
// reach outside are stubbed: the kick (it would start a second drain) and the
// org gate (it needs a signed-in member).
vi.mock("@/lib/ingest-kick", () => ({
  kickProcessing: vi.fn(async () => ({ mode: "idle" as const, pending: 0 })),
  kickReadyCheck: vi.fn(),
  analyzeWhenStill: vi.fn(),
}))
vi.mock("@/lib/note-set-access", () => ({
  requireFileOrgOrResponse: vi.fn(async () => ({ orgId: "org", noteSetId: "set" })),
}))

const { addBatchFile, openBatch, receiveBatchFile } = await import("./ingest-batch.js")
const { drainQueue } = await import("./ingest-queue.js")
const { getStorage } = await import("./storage/index.js")
const { ORIGINAL_KEEP_MS, sweepExpiredOriginals } = await import("./original-scan.js")
const { GET } = await import("../app/api/files/[id]/image/route.js")

const fixture = (rel: string) =>
  join(privateFixtures(fileURLToPath(new URL("../../../../packages/core/src/orient/fixtures", import.meta.url))), rel)

const altoSaxPage = fixture("straight-alto-sax.png")

const originalOf = (id: string) =>
  GET(new Request(`http://app/api/files/${id}/image?variant=original`), {
    params: Promise.resolve({ id }),
  })

describe.skipIf(!hasTestDb || !hasFixtures(altoSaxPage))("original scans, from intake to expiry (DB integration)", () => {
  let blobDir = ""
  let png: Buffer

  beforeAll(async () => {
    connectTestDb()
    blobDir = await mkdtemp(join(tmpdir(), "notegruva-originals-"))
    process.env.LOCAL_BLOB_DIR = blobDir
    process.env.BLOB_PATH_PREFIX = "test"
    process.env.DEFAULT_STORAGE_MODE = "local"
    png = await readFile(altoSaxPage)
  })
  afterAll(async () => {
    await disconnectTestDb()
    await rm(blobDir, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await resetDb()
  })

  async function pagesOf(noteSetId: string) {
    return connectTestDb().select().from(files).where(eq(files.noteSetId, noteSetId))
  }

  it("serves an SFTP page as it came in, and stops when it expires", async () => {
    const received = await receiveBatchFile("org", { name: "scan.png", mimeType: "image/png", buffer: png })
    if (!received.accepted) throw new Error(received.reason)

    await drainQueue(received.noteSetId, getStorage("local"))

    const [page] = await pagesOf(received.noteSetId)
    expect(page.status).toBe("done")
    // The pencil measure is stored with the raw page (a printed part: little or none).
    expect(page.pencilMarks).toBeTypeOf("number")
    expect(page.pencilMarks).toBeLessThan(300)
    const res = await originalOf(page.id)
    expect(res.status).toBe(200)
    const served = Buffer.from(await res.arrayBuffer())
    expect(served.equals(png)).toBe(true)
    // What makes this worth having: raw is the cleaned page by now.
    expect((await getStorage("local").read(page.id, "raw")).equals(png)).toBe(false)

    // Past the date the route refuses, even with the blob still there.
    await connectTestDb()
      .update(files)
      .set({ originalExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(files.id, page.id))
    expect((await originalOf(page.id)).status).toBe(404)
  }, 120_000)

  it("marks a page the scanner cut off, but not a whole one, nor a picture of unknown size", async () => {
    // The fixture stopped mid-staff, as a frame too small for the sheet does.
    const { width = 0, height = 0 } = await sharp(png).metadata()
    const cutOff = await sharp(png)
      .extract({ left: 0, top: 0, width, height: Math.round(height * 0.35) })
      .png()
      .toBuffer()
    /** The image as a scanner sends it: a PDF page as wide as A4. */
    const scan = async (image: Buffer) => {
      const pdf = await PDFDocument.create()
      const embedded = await pdf.embedPng(image)
      const size = { width: 595, height: (595 * embedded.height) / embedded.width }
      pdf.addPage([size.width, size.height]).drawImage(embedded, { x: 0, y: 0, ...size })
      return Buffer.from(await pdf.save())
    }
    const markOf = async (name: string, mimeType: string, buffer: Buffer) => {
      await resetDb()
      const received = await receiveBatchFile("org", { name, mimeType, buffer })
      if (!received.accepted) throw new Error(received.reason)
      await drainQueue(received.noteSetId, getStorage("local"))
      const [page] = await pagesOf(received.noteSetId)
      expect(page.status).toBe("done")
      return page.scanCut
    }
    expect(await markOf("cut.pdf", "application/pdf", await scan(cutOff))).toMatchObject({ edge: "bottom" })
    expect(await markOf("whole.pdf", "application/pdf", await scan(png))).toBeNull()
    expect(await markOf("cut.png", "image/png", cutOff)).toBeNull()
  }, 240_000)

  it("serves a TIFF from email as a PNG a browser can draw", async () => {
    const tiff = await sharp(png).tiff().toBuffer()
    const batch = await openBatch("org", "email", { title: "scan", titleHint: "scan" })
    await addBatchFile(batch, { name: "scan.tif", mimeType: "image/tiff", buffer: tiff })

    await drainQueue(batch.stagingNoteSetId, getStorage("local"))

    const [page] = await pagesOf(batch.stagingNoteSetId)
    const res = await originalOf(page.id)
    expect(res.status).toBe(200)
    const served = Buffer.from(await res.arrayBuffer())
    expect((await sharp(served).metadata()).format).toBe("png")
  }, 120_000)

  it("serves a browser upload as it came in", async () => {
    const batch = await openBatch("org", "upload", { title: "scan" })
    await addBatchFile(batch, { name: "scan.png", mimeType: "image/png", buffer: png })

    await drainQueue(batch.stagingNoteSetId, getStorage("local"))

    const [page] = await pagesOf(batch.stagingNoteSetId)
    expect(page.status).toBe("done")
    const res = await originalOf(page.id)
    expect(res.status).toBe(200)
    expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true)
  }, 120_000)

  it("the sweep deletes old originals and leaves new ones and other blobs", async () => {
    const storage = getStorage("local")
    await storage.upload("old", "original", png)
    await storage.upload("new", "original", png)
    await storage.upload("old", "cleaned", png)
    const dir = join(blobDir, "test")
    const longAgo = new Date(Date.now() - ORIGINAL_KEEP_MS - 60_000)
    await utimes(join(dir, "original", "old.png"), longAgo, longAgo)
    await utimes(join(dir, "cleaned", "old.png"), longAgo, longAgo)

    expect(await sweepExpiredOriginals(new Date(), storage)).toBe(1)

    await expect(stat(join(dir, "original", "old.png"))).rejects.toThrow()
    await expect(stat(join(dir, "original", "new.png"))).resolves.toBeDefined()
    await expect(stat(join(dir, "cleaned", "old.png"))).resolves.toBeDefined()
  })
})
