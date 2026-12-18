import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { eq } from "drizzle-orm"
import { setMetricsSink, resetMetricsSink } from "@notegruva/telemetry"
import type { TimingEvent } from "@notegruva/telemetry"
import {
  hasTestDb,
  connectTestDb,
  disconnectTestDb,
  resetDb,
  seedNoteSet,
  seedFile,
} from "../test/db.js"
import { files, ingestBatchDocuments, ingestBatches } from "../db/schema.js"
import type { BlobCategory, BlobStorage } from "../lib/storage/types.js"
import { preparePageAndStore } from "./process-and-store.js"
import { hasFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

// Runs the real worker path (orient, clean, split, extract, per-slice
// completeness signals) on real pages and counts the timing rows the
// rehearsal-mark detector emits. Before 2026-10-26 the detector ran at page
// level inside clean() and again per slice, so every unsplit page produced
// two `rehearsal.local` rows (43 % of page work in the 2026-10-25 batch).

const coreFixture = (rel: string) =>
  privateFixtures(fileURLToPath(new URL(`../../../../packages/core/src/${rel}`, import.meta.url)))
const altoSaxPage = coreFixture("orient/fixtures/straight-alto-sax.png")
const fluteOboePage = coreFixture("split/fixtures/festtog-flute-oboe.png")

const events: TimingEvent[] = []
const stageCount = (stage: string) => events.filter((e) => e.stage === stage).length

function memoryStorage(): BlobStorage {
  const blobs = new Map<string, Buffer>()
  return {
    mode: "local",
    upload: async (fileId: string, category: BlobCategory, buffer: Buffer) => {
      blobs.set(`${fileId}/${category}`, buffer)
      return `mem://${fileId}/${category}`
    },
    read: async (fileId: string, category: BlobCategory) => {
      const buf = blobs.get(`${fileId}/${category}`)
      if (!buf) throw new Error(`no blob ${fileId}/${category}`)
      return buf
    },
  } as unknown as BlobStorage
}

describe.skipIf(!hasTestDb)("preparePageAndStore rehearsal-mark detection (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
    setMetricsSink({ record: (e) => void events.push(e) })
  })
  afterAll(async () => {
    resetMetricsSink()
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    events.length = 0
  })

  it.skipIf(!hasFixtures(altoSaxPage))("detects rehearsal marks once for an unsplit page", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet()
    const fileId = await seedFile({ noteSetId, status: "processing", withStages: true })
    const page = await readFile(altoSaxPage)

    await preparePageAndStore(
      { id: fileId, originalName: "alto-sax.png", sortOrder: 0 },
      noteSetId,
      page,
      memoryStorage(),
    )

    const rows = await db.select().from(files).where(eq(files.noteSetId, noteSetId))
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe("done")
    const analysis = rows[0].cleanAnalysis as { rehearsalMarks?: unknown }
    // Stored, never left as the page-level null placeholder.
    expect(analysis.rehearsalMarks === null || Array.isArray(analysis.rehearsalMarks)).toBe(true)

    expect(stageCount("clean")).toBe(1)
    expect(stageCount("rehearsal.local")).toBe(1)
    expect(stageCount("rehearsal.vlm")).toBeLessThanOrEqual(1)
  }, 240_000)

  it.skipIf(!hasFixtures(fluteOboePage))("keeps the whole incoming page for every slice of a split page, apart from raw", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet()
    await db.insert(ingestBatches).values({
      id: "batch",
      orgId: "org",
      channel: "sftp",
      quietAt: new Date(),
      stagingNoteSetId: noteSetId,
    })
    await db.insert(ingestBatchDocuments).values({ id: "doc", batchId: "batch", name: "scan.png", sortStart: 0 })
    const fileId = await seedFile({ noteSetId, status: "processing", withStages: true })
    await db.update(files).set({ batchDocumentId: "doc" }).where(eq(files.id, fileId))
    const page = await readFile(fluteOboePage)
    const storage = memoryStorage()

    await preparePageAndStore({ id: fileId, originalName: "scan.png", sortOrder: 0 }, noteSetId, page, storage)

    const rows = await db.select().from(files).where(eq(files.noteSetId, noteSetId))
    expect(rows.length).toBeGreaterThan(1)
    for (const row of rows) {
      expect(row.originalExpiresAt).not.toBeNull()
      expect((await storage.read(row.id, "original")).equals(page)).toBe(true)
      expect((await storage.read(row.id, "raw")).equals(page)).toBe(false)
    }
  }, 240_000)

  it.skipIf(!hasFixtures(fluteOboePage))("detects rehearsal marks once per voice slice for a stacked-voice page", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet()
    const fileId = await seedFile({ noteSetId, status: "processing", withStages: true })
    const page = await readFile(fluteOboePage)

    await preparePageAndStore(
      { id: fileId, originalName: "flute-oboe.png", sortOrder: 0 },
      noteSetId,
      page,
      memoryStorage(),
    )

    const rows = await db.select().from(files).where(eq(files.noteSetId, noteSetId))
    expect(rows.length).toBeGreaterThan(1)
    expect(stageCount("clean")).toBe(1)
    expect(stageCount("rehearsal.local")).toBe(rows.length)
    expect(stageCount("rehearsal.vlm")).toBeLessThanOrEqual(rows.length)
  }, 240_000)
})
