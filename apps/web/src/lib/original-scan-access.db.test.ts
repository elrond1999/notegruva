import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files } from "../db/schema.js"

// The org gate and both delete actions, for real, on real local blobs. Only the
// WorkOS session and Next's request helpers are stubbed, so each test can act
// "as" a chosen org.
const getOrgId = vi.fn<() => Promise<string>>()
vi.mock("@/lib/auth", () => ({ getOrgId, getOrganizationName: vi.fn(async () => "Org") }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({})) }))

const { getStorage } = await import("./storage/index.js")
const { GET } = await import("../app/api/files/[id]/image/route.js")
const { deleteNoteSet } = await import("../app/actions.js")
const { deleteFile } = await import("../app/notesett/[id]/actions.js")

const IN_A_WEEK = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
const SCAN = Buffer.from("the page as it came in")

const originalOf = (id: string) =>
  GET(new Request(`http://app/api/files/${id}/image?variant=original`), {
    params: Promise.resolve({ id }),
  })

describe.skipIf(!hasTestDb)("original scans: who can see them, and deleting them (DB integration)", () => {
  let blobDir = ""

  beforeAll(async () => {
    connectTestDb()
    blobDir = await mkdtemp(join(tmpdir(), "notegruva-originals-"))
    process.env.LOCAL_BLOB_DIR = blobDir
    process.env.BLOB_PATH_PREFIX = "test"
  })
  afterAll(async () => {
    await disconnectTestDb()
    await rm(blobDir, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await resetDb()
    getOrgId.mockReset()
    getOrgId.mockResolvedValue("org-a")
  })

  /** A page in org-a with an original on disk, and optionally a cleaned blob. */
  async function seedPage(opts: { withCleaned?: boolean; noteSetId?: string } = {}) {
    const noteSetId = opts.noteSetId ?? (await seedNoteSet({ orgId: "org-a", storageMode: "local" }))
    const fileId = await seedFile({ noteSetId, status: "done" })
    const storage = getStorage("local")
    await storage.upload(fileId, "original", SCAN)
    const cleanedBlobUrl = opts.withCleaned ? await storage.upload(fileId, "cleaned", SCAN) : null
    await connectTestDb()
      .update(files)
      .set({ originalExpiresAt: IN_A_WEEK, cleanedBlobUrl })
      .where(eq(files.id, fileId))
    return { noteSetId, fileId }
  }

  const originalOnDisk = (fileId: string) => join(blobDir, "test", "original", `${fileId}.png`)

  it("shows an original to its own org and answers 404 to another org", async () => {
    const { fileId } = await seedPage()

    const own = await originalOf(fileId)
    expect(own.status).toBe(200)
    expect(Buffer.from(await own.arrayBuffer()).equals(SCAN)).toBe(true)

    getOrgId.mockResolvedValue("org-b")
    expect((await originalOf(fileId)).status).toBe(404)
  })

  it("renders only the requested legacy scanner page without rewriting or extending its original", async () => {
    const { fileId } = await seedPage()
    const db = connectTestDb()
    const old = { sourceId: "old-source", sourcePageNumber: 2, createdAt: new Date(0) }
    await db.update(files).set(old).where(eq(files.id, fileId))
    const render = vi.spyOn(await import("./source-cache.js"), "recoverScannerPage")
    render.mockResolvedValue({ scannerMasks: true, image: Buffer.from("complete"), longSideMm: 297 })
    try {
      getOrgId.mockResolvedValue("org-b")
      expect((await originalOf(fileId)).status).toBe(404)
      expect(render).not.toHaveBeenCalled()
      getOrgId.mockResolvedValue("org-a")
      const response = await originalOf(fileId)
      expect(await response.text()).toBe("complete")
      expect(response.headers.get("Cache-Control")).toContain("private")
      expect(render).toHaveBeenCalledWith("old-source", 2, getStorage("local"), expect.any(String))
      const [row] = await db.select().from(files).where(eq(files.id, fileId))
      expect(row.originalExpiresAt).toEqual(IN_A_WEEK)
      expect(await getStorage("local").read(fileId, "original")).toEqual(SCAN)
      render.mockRejectedValueOnce(new Error("missing source"))
      expect(await (await originalOf(fileId)).text()).toBe(SCAN.toString())
      await db.update(files).set({ createdAt: new Date("2026-12-16") }).where(eq(files.id, fileId))
      expect(await (await originalOf(fileId)).text()).toBe(SCAN.toString())
      await db.update(files).set({ ...old, originalExpiresAt: new Date(0) }).where(eq(files.id, fileId))
      expect((await originalOf(fileId)).status).toBe(404)
      expect(render).toHaveBeenCalledTimes(2)
    } finally {
      render.mockRestore()
    }
  })

  it("deleteFile removes the original along with the page's other blobs", async () => {
    const { fileId } = await seedPage({ withCleaned: true })

    await deleteFile(fileId)

    await expect(stat(originalOnDisk(fileId))).rejects.toThrow()
    await expect(stat(join(blobDir, "test", "cleaned", `${fileId}.png`))).rejects.toThrow()
  })

  it("deleteFile removes the original of a page that has no other blob", async () => {
    const { fileId } = await seedPage()

    await deleteFile(fileId)

    await expect(stat(originalOnDisk(fileId))).rejects.toThrow()
  })

  it("deleteNoteSet removes every page's original and leaves other sets alone", async () => {
    const first = await seedPage({ withCleaned: true })
    const second = await seedPage({ noteSetId: first.noteSetId })
    const other = await seedPage()

    await deleteNoteSet(first.noteSetId)

    await expect(stat(originalOnDisk(first.fileId))).rejects.toThrow()
    await expect(stat(originalOnDisk(second.fileId))).rejects.toThrow()
    await expect(stat(originalOnDisk(other.fileId))).resolves.toBeDefined()
  })
})
