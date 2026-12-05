import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet } from "../test/db.js"
import { files, stageRuns } from "../db/schema.js"
import type { BlobStorage } from "../lib/storage/types.js"
import { pipeline } from "@notegruva/core/pipeline"

const { intakeImage } = await import("./ingest-intake.js")
const { findQueuedNoteSets } = await import("./ingest-queue.js")

/**
 * Idle workers look for queued pages on their own (lib/worker-loop.ts), so a
 * page row is claimable the moment it lands. These prove an image page never
 * lands before its blob.
 */
describe.skipIf(!hasTestDb)("image intake (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("stores the image before its page row exists, and the row lands with its blob and stage runs", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet()
    let queuedWhileUploading: string[] | null = null
    const storage = {
      upload: async (id: string) => {
        queuedWhileUploading = await findQueuedNoteSets()
        return `blob://raw/${id}`
      },
      read: async () => Buffer.alloc(0),
    } as unknown as BlobStorage

    const id = await intakeImage(noteSetId, storage, "side1.png", Buffer.from("png"))

    expect(queuedWhileUploading).toEqual([])
    const [row] = await db.select().from(files).where(eq(files.id, id))
    expect(row).toMatchObject({ status: "pending", rawBlobUrl: `blob://raw/${id}`, fileSize: 3 })
    const stages = await db.select().from(stageRuns).where(eq(stageRuns.fileId, id))
    expect(stages.map((s) => s.stage).sort()).toEqual(pipeline.fileStages.map((s) => s.name).sort())
  })

  it("lands no row when the upload fails", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet()
    const storage = {
      upload: async () => {
        throw new Error("S3 is down")
      },
      read: async () => Buffer.alloc(0),
    } as unknown as BlobStorage

    await expect(intakeImage(noteSetId, storage, "side1.png", Buffer.from("png"))).rejects.toThrow("S3 is down")
    expect(await db.select().from(files).where(eq(files.noteSetId, noteSetId))).toEqual([])
  })
})
