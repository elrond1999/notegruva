import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { and, eq, isNull } from "drizzle-orm"
import sharp from "sharp"
import { files, manualActions, noteSets, stageRuns } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"

// The real "Rediger bilde" action on a real local blob. Only the session,
// Next's request helpers, the OCR of the extract stage, the queue kick and
// Phase 2 itself are stubbed.
vi.mock("@/lib/auth", () => ({ getOrgId: vi.fn(async () => "org-a"), getOrganizationName: vi.fn(async () => "Org") }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({ user: { email: "a@example.com" } })) }))
const executeExtractStage = vi.fn(async () => ({ ocrText: "Trumpet 1", lines: [] }))
vi.mock("@notegruva/core/pipeline/stages/extract-stage", () => ({ executeExtractStage }))
const kickProcessing = vi.fn(async () => ({ mode: "idle", pending: 0 }))
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickProcessing }))
const runDedupe = vi.fn(async () => {})
vi.mock("@/lib/run-dedupe", () => ({ runDedupe }))

const { getStorage } = await import("./storage/index.js")
const { countPendingImageEdits, requeueEditedPages, readStartTime } = await import("./image-edits.js")
const { startPipelineIfReady } = await import("./note-set-ready.js")
const { processExtractOnly } = await import("./process-and-store.js")
const { applyImageEdit, storeImageEdit } = await import("../app/notesett/[id]/actions.js")
const { syncBlocker } = await import("./external/sync-queue.js")

describe.skipIf(!hasTestDb)("image edits that wait for a re-analysis", () => {
  let blobDir = ""

  beforeAll(async () => {
    connectTestDb()
    blobDir = await mkdtemp(join(tmpdir(), "notegruva-image-edits-"))
    process.env.LOCAL_BLOB_DIR = blobDir
    process.env.BLOB_PATH_PREFIX = "test"
  })
  afterAll(async () => {
    await disconnectTestDb()
    await rm(blobDir, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await resetDb()
    executeExtractStage.mockClear()
    kickProcessing.mockClear()
    runDedupe.mockClear()
  })

  /** A finished set in org-a with `count` pages, each 40 wide and 20 high. */
  async function seedSet(count: number) {
    const noteSetId = await seedNoteSet({ orgId: "org-a", storageMode: "local", pipelineStatus: "done" })
    const storage = getStorage("local")
    const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#fff" } }).png().toBuffer()
    const fileIds: string[] = []
    for (let i = 0; i < count; i++) {
      const fileId = await seedFile({ noteSetId, status: "done", withStages: true })
      const cleanedBlobUrl = await storage.upload(fileId, "cleaned", png)
      await connectTestDb().update(files).set({ cleanedBlobUrl }).where(eq(files.id, fileId))
      await connectTestDb().update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, fileId))
      fileIds.push(fileId)
    }
    return { noteSetId, fileIds }
  }

  async function fileOf(fileId: string) {
    const [row] = await connectTestDb().select().from(files).where(eq(files.id, fileId))
    return row
  }

  /** What a worker does with a queued page whose image is already cleaned. */
  async function readAsWorker(noteSetId: string, fileId: string, readStartedAt?: Date) {
    const storage = getStorage("local")
    readStartedAt ??= await readStartTime()
    await processExtractOnly(fileId, noteSetId, await storage.read(fileId, "cleaned"), "sheet", storage, readStartedAt)
  }

  async function statusOf(noteSetId: string) {
    const [row] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, noteSetId))
    return row.pipelineStatus
  }

  it("turning a page saves the image and leaves the set as it was", async () => {
    const { noteSetId, fileIds } = await seedSet(3)
    await applyImageEdit(fileIds[0], { rotation: 90, crop: null })
    await applyImageEdit(fileIds[1], { rotation: 180, crop: null })

    const turned = await sharp(await getStorage("local").read(fileIds[0], "cleaned")).metadata()
    expect([turned.width, turned.height]).toEqual([20, 40])
    expect(await statusOf(noteSetId)).toBe("done")
    expect(await countPendingImageEdits(noteSetId)).toBe(2)
    // The save never reads the page: OCR does not run on the web machine.
    expect(executeExtractStage).not.toHaveBeenCalled()
    expect((await fileOf(fileIds[0])).status).toBe("done")
  })

  it("editing one page twice counts once, and another set's edits do not count", async () => {
    const a = await seedSet(2)
    const b = await seedSet(1)
    await applyImageEdit(a.fileIds[0], { rotation: 90, crop: null })
    await applyImageEdit(a.fileIds[0], { rotation: 90, crop: null })
    await applyImageEdit(b.fileIds[0], { rotation: 90, crop: null })
    expect(await countPendingImageEdits(a.noteSetId)).toBe(1)
  })

  it("the set cannot be uploaded until a worker has read the edited page", async () => {
    const { noteSetId, fileIds } = await seedSet(2)
    const asSynced = { id: noteSetId, pipelineStatus: "done", title: "Loch Lomond", reviewReason: null }
    await applyImageEdit(fileIds[0], { rotation: 90, crop: null })
    expect(await syncBlocker(asSynced)).toMatchObject({ code: "NOT_READY" })

    // Only the edited page is queued, with only its extract stage to run.
    expect(await requeueEditedPages(noteSetId)).toBe(1)
    expect((await fileOf(fileIds[0])).status).toBe("pending")
    expect((await fileOf(fileIds[1])).status).toBe("done")
    const stages = await connectTestDb().select().from(stageRuns).where(eq(stageRuns.fileId, fileIds[0]))
    expect(Object.fromEntries(stages.map((s) => [s.stage, s.status]))).toEqual({
      orient: "done",
      clean: "done",
      extract: "pending",
    })
    // Queued is not read: the edit still waits.
    expect(await countPendingImageEdits(noteSetId)).toBe(1)

    await readAsWorker(noteSetId, fileIds[0])
    expect((await fileOf(fileIds[0])).status).toBe("done")
    expect(await countPendingImageEdits(noteSetId)).toBe(0)
    expect(await syncBlocker(asSynced)).toBeNull()
  })

  it("an edit saved while the page was being read still waits", async () => {
    const { noteSetId, fileIds } = await seedSet(1)
    const readStartedAt = new Date(Date.now() - 60_000)
    await applyImageEdit(fileIds[0], { rotation: 90, crop: null })
    await requeueEditedPages(noteSetId)
    const editedPreview = (await fileOf(fileIds[0])).previewBlobUrl
    const editedPreviewBytes = await getStorage("local").read(fileIds[0], "preview")
    await readAsWorker(noteSetId, fileIds[0], readStartedAt)
    expect((await fileOf(fileIds[0])).status).toBe("done")
    expect(await countPendingImageEdits(noteSetId)).toBe(1)
    // The read held the old image: its preview does not replace the edit's.
    expect((await fileOf(fileIds[0])).previewBlobUrl).toBe(editedPreview)
    expect((await getStorage("local").read(fileIds[0], "preview")).equals(editedPreviewBytes)).toBe(true)
  })

  it("an edited page whose read failed is not queued again by itself", async () => {
    const { noteSetId, fileIds } = await seedSet(2)
    await applyImageEdit(fileIds[0], { rotation: 90, crop: null })
    await connectTestDb().update(files).set({ status: "failed" }).where(eq(files.id, fileIds[0]))

    expect(await requeueEditedPages(noteSetId)).toBe(0)
    expect((await fileOf(fileIds[0])).status).toBe("failed")
    // The analysis runs on the pages that are done, and the edit still waits.
    await startPipelineIfReady(noteSetId, "org-a")
    expect(kickProcessing).not.toHaveBeenCalled()
    expect(runDedupe).toHaveBeenCalledTimes(1)
    expect(await countPendingImageEdits(noteSetId)).toBe(1)
  })

  it("an analysis has the edited pages read first, then starts", async () => {
    const { noteSetId, fileIds } = await seedSet(2)
    await applyImageEdit(fileIds[0], { rotation: 90, crop: null })

    await startPipelineIfReady(noteSetId, "org-a")
    expect(kickProcessing).toHaveBeenCalledWith(noteSetId, "org-a")
    expect(runDedupe).not.toHaveBeenCalled()
    expect(await statusOf(noteSetId)).toBe("file_processing")
    expect((await fileOf(fileIds[0])).status).toBe("pending")
    const noteSetStages = () =>
      connectTestDb().select().from(stageRuns).where(and(eq(stageRuns.noteSetId, noteSetId), isNull(stageRuns.fileId)))
    expect(await noteSetStages()).toHaveLength(0)

    // Still queued: a second check waits for the page.
    await startPipelineIfReady(noteSetId, "org-a")
    expect(runDedupe).not.toHaveBeenCalled()

    await readAsWorker(noteSetId, fileIds[0])
    await startPipelineIfReady(noteSetId, "org-a")
    expect(runDedupe).toHaveBeenCalledTimes(1)
    expect(kickProcessing).toHaveBeenCalledTimes(1)
    expect((await noteSetStages()).length).toBeGreaterThan(0)
  })

  describe("an edit the browser made (storeImageEdit)", () => {
    async function image(width: number, height: number, format: "png" | "webp") {
      const img = sharp({ create: { width, height, channels: 3, background: "#f00" } })
      return format === "png" ? img.png().toBuffer() : img.webp({ quality: 80 }).toBuffer()
    }

    function form(fileId: string, cleaned: Buffer, preview: Buffer, previewType = "image/webp") {
      const f = new FormData()
      f.set("fileId", fileId)
      f.set("edit", JSON.stringify({ rotation: 90, crop: null }))
      f.set("cleaned", new Blob([new Uint8Array(cleaned)], { type: "image/png" }), "cleaned.png")
      f.set("preview", new Blob([new Uint8Array(preview)], { type: previewType }), "preview")
      // A page this small is its own display image too.
      f.set("display", new Blob([new Uint8Array(preview)], { type: previewType }), "display")
      return f
    }

    it("stores the browser's images as they are and stamps the page like the server's path", async () => {
      const { noteSetId, fileIds } = await seedSet(1)
      await connectTestDb()
        .update(files)
        .set({ pageApprovedAt: new Date(), pageApprovedBy: "someone" })
        .where(eq(files.id, fileIds[0]))
      const cleaned = await image(20, 40, "png")
      const preview = await image(20, 40, "webp")

      expect(await storeImageEdit(form(fileIds[0], cleaned, preview))).toEqual({ stored: true })

      const storage = getStorage("local")
      expect((await storage.read(fileIds[0], "cleaned")).equals(cleaned)).toBe(true)
      expect((await storage.read(fileIds[0], "preview")).equals(preview)).toBe(true)
      expect((await storage.read(fileIds[0], "display")).equals(preview)).toBe(true)
      const row = await fileOf(fileIds[0])
      expect(row.imageEditedAt).not.toBeNull()
      expect(row.pageApprovedAt).toBeNull()
      expect(await countPendingImageEdits(noteSetId)).toBe(1)
      expect(executeExtractStage).not.toHaveBeenCalled()
      const [action] = await connectTestDb().select().from(manualActions).where(eq(manualActions.noteSetId, noteSetId))
      expect(action.action).toBe("page.image.edit")
      expect(action.after).toMatchObject({ rotation: 90, crop: null, madeBy: "browser" })
    })

    it("turns a PNG preview and display image (Safari) into WebP", async () => {
      const { fileIds } = await seedSet(1)
      const result = await storeImageEdit(
        form(fileIds[0], await image(20, 40, "png"), await image(20, 40, "png"), "image/png"),
      )
      expect(result).toEqual({ stored: true })
      for (const category of ["preview", "display"] as const) {
        const meta = await sharp(await getStorage("local").read(fileIds[0], category)).metadata()
        expect([meta.format, meta.width, meta.height]).toEqual(["webp", 20, 40])
      }
    })

    it("stores nothing when the image is not the edit's size, so the server can make it", async () => {
      const { noteSetId, fileIds } = await seedSet(1)
      const before = await getStorage("local").read(fileIds[0], "cleaned")
      // Not turned: 40 x 20 where a quarter turn gives 20 x 40.
      const result = await storeImageEdit(form(fileIds[0], await image(40, 20, "png"), await image(40, 20, "webp")))
      expect(result.stored).toBe(false)
      expect((await getStorage("local").read(fileIds[0], "cleaned")).equals(before)).toBe(true)
      expect((await fileOf(fileIds[0])).imageEditedAt).toBeNull()
      expect(await connectTestDb().select().from(manualActions).where(eq(manualActions.noteSetId, noteSetId))).toHaveLength(0)

      // The fallback, as the lightbox calls it.
      await applyImageEdit(fileIds[0], { rotation: 90, crop: null }, "refused: wrong size")
      const turned = await sharp(await getStorage("local").read(fileIds[0], "cleaned")).metadata()
      expect([turned.width, turned.height]).toEqual([20, 40])
      const display = await sharp(await getStorage("local").read(fileIds[0], "display")).metadata()
      expect([display.format, display.width, display.height]).toEqual(["webp", 20, 40])
      const [action] = await connectTestDb().select().from(manualActions).where(eq(manualActions.noteSetId, noteSetId))
      expect(action.after).toMatchObject({ madeBy: "server", fallbackReason: "refused: wrong size" })
    })

    it("stores nothing when the page changed since the editor opened", async () => {
      const { fileIds } = await seedSet(1)
      const opened = (await fileOf(fileIds[0])).updatedAt.getTime()
      const f = form(fileIds[0], await image(20, 40, "png"), await image(20, 40, "webp"))
      f.set("base", String(opened - 1000))
      expect(await storeImageEdit(f)).toEqual({ stored: false, reason: "page changed since the editor opened" })
      f.set("base", String(opened))
      expect(await storeImageEdit(f)).toEqual({ stored: true })
    })

    it("refuses a page of another org", async () => {
      const otherSet = await seedNoteSet({ orgId: "org-b", storageMode: "local" })
      const fileId = await seedFile({ noteSetId: otherSet, status: "done" })
      await expect(
        storeImageEdit(form(fileId, await image(20, 40, "png"), await image(20, 40, "webp"))),
      ).rejects.toThrow()
    })
  })
})
