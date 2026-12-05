import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, ingestBatchDocuments, ingestBatches, noteSets } from "../db/schema.js"
import { eq } from "drizzle-orm"
import { createId } from "./ids.js"

// The sync queue module reaches the browser runner and the auth layer; the
// listing needs neither (same mocks as sync-queue.db.test.ts).
vi.mock("./external/browser-sink", () => ({ BrowserSink: class {} }))
vi.mock("./external/ingest-files", () => ({ loadIngestFiles: vi.fn(async () => []) }))
vi.mock("@/lib/note-set-approval", () => ({ isApprovalCurrent: vi.fn(async () => true) }))

const { loadActivity } = await import("./activity.js")

const ORG = "test-org"

/** A batch with its staging set and one document of `pages` pages, `done` of them read. */
async function seedBatch(status: "open" | "closed" | "grouped", pages: number, done: number, channel = "sftp") {
  const db = connectTestDb()
  const staging = await seedNoteSet({ orgId: ORG })
  const batchId = createId()
  await db.insert(ingestBatches).values({
    id: batchId,
    orgId: ORG,
    channel,
    status,
    quietAt: new Date(),
    stagingNoteSetId: staging,
  })
  const docId = createId()
  await db.insert(ingestBatchDocuments).values({ id: docId, batchId, name: "scan.pdf", sortStart: 0 })
  for (let i = 0; i < pages; i++) {
    const fileId = await seedFile({ noteSetId: staging, status: i < done ? "done" : "pending", sortOrder: i })
    await db.update(files).set({ batchDocumentId: docId }).where(eq(files.id, fileId))
  }
  return { batchId, staging }
}

describe.skipIf(!hasTestDb)("loadActivity (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("is empty for a quiet org", async () => {
    await seedNoteSet({ orgId: ORG, pipelineStatus: "done" })
    expect(await loadActivity(ORG)).toEqual({ intake: [], processing: [], sync: [] })
  })

  it("lists open and closed batches with their files and pages, not grouped or moved ones", async () => {
    const open = await seedBatch("open", 3, 1)
    const closed = await seedBatch("closed", 2, 2, "email")
    await seedBatch("grouped", 4, 4)
    await seedBatch("open", 1, 0, "moved")
    const { intake } = await loadActivity(ORG)
    expect(intake).toHaveLength(2)
    expect(intake).toContainEqual({ id: open.batchId, channel: "sftp", state: "receiving", files: 1, pages: 3, processed: 1 })
    expect(intake).toContainEqual({ id: closed.batchId, channel: "email", state: "sorting", files: 1, pages: 2, processed: 2 })
  })

  it("lists sets being read, but not the staging set of an open batch, an empty set or another org's", async () => {
    await seedBatch("open", 2, 0)
    const reading = await seedNoteSet({ orgId: ORG, title: "Libertango", pipelineStatus: "analyzing" })
    await seedFile({ noteSetId: reading, status: "done" })
    // "Nytt tomt notesett" starts as file_processing with no pages: not being read.
    await seedNoteSet({ orgId: ORG, title: "Tomt", pipelineStatus: "file_processing" })
    const other = await seedNoteSet({ orgId: "other-org", pipelineStatus: "analyzing" })
    await seedFile({ noteSetId: other })
    const { processing } = await loadActivity(ORG)
    expect(processing).toEqual([{ id: reading, title: "Libertango", pipelineStatus: "analyzing" }])
  })

  it("leaves out the holder of a grouped batch's unsorted pages, but not a staging set reused as a note set", async () => {
    // Grouping left 2 pages it could not place: the staging set holds them,
    // still file_processing, and is never analyzed (prod, 2026-11-28).
    const holder = await seedBatch("grouped", 2, 2)
    const db = connectTestDb()
    await db.update(ingestBatches).set({ unsortedPages: 2 }).where(eq(ingestBatches.id, holder.batchId))
    // A batch of one song: grouping kept its staging set as the note set.
    const reused = await seedBatch("grouped", 3, 3)
    await db.update(noteSets).set({ pipelineStatus: "analyzing" }).where(eq(noteSets.id, reused.staging))
    const { processing } = await loadActivity(ORG)
    expect(processing.map((p) => p.id)).toEqual([reused.staging])
  })

  it("leaves out a set that is uploading to Styreportalen", async () => {
    const leaving = await seedNoteSet({ orgId: ORG, pipelineStatus: "analyzing", externalIngestStatus: "queued" })
    await seedFile({ noteSetId: leaving, status: "done" })
    const { processing, sync } = await loadActivity(ORG)
    expect(processing).toEqual([])
    expect(sync.map((s) => s.id)).toEqual([leaving])
  })
})
