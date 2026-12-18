import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { and, eq } from "drizzle-orm"
import sharp from "sharp"
import type { ExtractStageOutput } from "@notegruva/core/pipeline"
import { files, stageRuns } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import type { BlobStorage } from "./storage/types.js"

// Every path that reads a page must save all of the reading. Only the OCR is a
// stand-in; the saving and the reader (`readPageEvidence`) are the real ones.

const READING: ExtractStageOutput = {
  ocrText: "Trumpet 1",
  lines: [{ text: "Trumpet 1", height: 40, centerY: 100, centerX: 200 }],
  rawLines: [{ text: "Trumpet 1", height: 40, centerY: 100, centerX: 200 }],
  pageHeight: 3000,
  pageWidth: 2100,
  symbolSource: "template",
  musicRegions: [{ topFrac: 0.2, bottomFrac: 0.9 }],
  imageHash: "ff00",
  staffWidth: 0.83,
  ocrUpscaled: true,
  marginLines: [{ text: "Ordrenummer 000049457 Test Buyer Lisens til 1 utskrift", side: "left" }],
}
const executeExtractStage = vi.fn(async () => READING)
vi.mock("@notegruva/core/pipeline/stages/extract-stage", () => ({ executeExtractStage }))

const ORIENT = { correction: 0, corrected: false, skewDeg: 0, signals: {}, imageType: "sheet", isBlank: false }
const CLEAN = {
  crop: { left: 0, top: 0, width: 40, height: 20 },
  isBlank: false,
  bleedZones: [],
  staffSystemCount: 0,
  hasFinalBarline: false,
  rehearsalMarks: [],
}
vi.mock("@/lib/process-file", () => ({
  processFileBuffer: vi.fn(async (buffer: Buffer) => ({
    cleanedBuffer: buffer,
    previewBuffer: buffer,
    cleanAnalysis: CLEAN,
    orientAnalysis: ORIENT,
    extractResult: READING,
  })),
}))

vi.mock("@/lib/auth", () => ({ getOrgId: vi.fn(async () => "org-a"), getOrganizationName: vi.fn(async () => "Org") }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({ user: { email: "a@example.com" } })) }))

const { readFinishedPages } = await import("./note-set-progress.js")
const { processAndStore, processCleanedAndStore, processExtractOnly } = await import("./process-and-store.js")
const { readPageEvidence } = await import("./staged-page-evidence.js")

const storage = { mode: "local", upload: async (id: string) => `mem://${id}` } as unknown as BlobStorage

describe.skipIf(!hasTestDb)("a page's reading as it is saved", () => {
  let page: Buffer
  beforeAll(async () => {
    connectTestDb()
    page = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#fff" } }).png().toBuffer()
  })
  afterAll(() => disconnectTestDb())
  beforeEach(() => resetDb())

  const paths: Array<[string, (fileId: string, noteSetId: string) => Promise<void>]> = [
    ["the whole pipeline", (id, set) => processAndStore(id, set, page, storage)],
    ["extract only", (id, set) => processExtractOnly(id, set, page, "sheet", storage, new Date())],
    [
      "a page cleaned before",
      (id, set) =>
        processCleanedAndStore(
          id,
          set,
          page,
          ORIENT as unknown as Parameters<typeof processCleanedAndStore>[3],
          CLEAN as unknown as Parameters<typeof processCleanedAndStore>[4],
          storage,
        ),
    ],
  ]

  it.each(paths)("keeps every field: %s", async (_name, run) => {
    const noteSetId = await seedNoteSet()
    const fileId = await seedFile({ noteSetId, status: "processing", withStages: true })

    await run(fileId, noteSetId)

    const [row] = await connectTestDb()
      .select({ result: stageRuns.result })
      .from(stageRuns)
      .where(and(eq(stageRuns.fileId, fileId), eq(stageRuns.stage, "extract")))
    const { musicRegions: _regions, ...kept } = READING
    expect(row.result).toEqual(kept)

    // What grouping reads back: the store's order number and the staff width.
    const evidence = (await readPageEvidence([fileId])).get(fileId)
    expect(evidence?.fingerprints).toContain("order:49457")
    expect(evidence?.staffWidth).toBe(0.83)
  })

  it("keeps the margin text from the browser", async () => {
    const noteSetId = await seedNoteSet({ orgId: "org-a" })
    const fileId = await seedFile({ noteSetId, status: "processing", withStages: true })
    await processExtractOnly(fileId, noteSetId, page, "sheet", storage, new Date())

    await connectTestDb().update(files).set({ status: "done" }).where(eq(files.id, fileId))
    const [status] = await readFinishedPages(noteSetId, [fileId])

    expect(status.extract).toMatchObject({ ocrText: "Trumpet 1" })
    expect(JSON.stringify(status)).not.toContain("Test Buyer")
  })
})
