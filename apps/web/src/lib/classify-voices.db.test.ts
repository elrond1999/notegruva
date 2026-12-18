import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import { files, noteSets, stageRuns } from "@/db/schema"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "@/test/db"
import { createId } from "@/lib/ids"
import { planVoiceSuggestions } from "./classify-voices"

vi.mock("@/lib/auth", () => ({ getOrgId: async () => "test-org" }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
const { previewVoiceSuggestions, applyVoiceSuggestions } = await import("@/app/notesett/[id]/voice-suggestion-actions")

async function addPage(noteSetId: string, text: string, extra: Partial<typeof files.$inferInsert> = {}) {
  const fileId = await seedFile({ noteSetId, status: "done", originalName: "example.pdf (side 1)" })
  const parts = text.split("\n")
  if (Object.keys(extra).length) await connectTestDb().update(files).set(extra).where(eq(files.id, fileId))
  await connectTestDb().insert(stageRuns).values({
    id: createId(), noteSetId, fileId, stage: "extract", status: "done",
    result: { ocrText: text, pageHeight: 1200, lines: parts.map((s, i) => ({
      text: s, height: 15, centerY: 50 + i * 30, centerX: 280,
    })) },
  })
  return fileId
}

describe.skipIf(!hasTestDb)("suggestions from saved OCR", () => {
  beforeAll(() => { connectTestDb() })
  afterAll(disconnectTestDb)
  beforeEach(resetDb)

  it("previews voice suggestions and saves only the selected pages", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const flute = await addPage(noteSetId, "CONCERT MARCH\nCFLUTE", { sortOrder: 1 })
    const cornet = await addPage(noteSetId, "CONCERT MARCH\n2nd Bb CORNET", { sortOrder: 2 })
    const suggestions = await previewVoiceSuggestions(noteSetId)
    expect(suggestions?.map((s) => [s.fileId, s.voice])).toEqual([
      [flute, "flute (C)"], [cornet, "cornet 2 (Bb)"],
    ])
    expect(await applyVoiceSuggestions(noteSetId, suggestions!.filter((s) => s.fileId === flute)))
      .toEqual({ saved: 1, skipped: 0 })
    const updated = await connectTestDb().query.files.findFirst({ where: eq(files.id, flute) })
    expect(updated).toMatchObject({
      pageCategory: "instrument",
      pageCategorySource: "manual",
      assignedInstrument: { name: "flute", key: "C", voice: 1 },
      assignedInstrumentSource: "manual",
    })
    expect((await previewVoiceSuggestions(noteSetId))?.map((p) => p.fileId)).toEqual([cornet])
  })

  it("excludes ignored, approved, out-of-date OCR and manual pages", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const text = "CONCERT MARCH\nBARITONSAX"
    await addPage(noteSetId, text, { pageCategorySource: "manual" })
    await addPage(noteSetId, text, { pageApprovedAt: new Date() })
    await addPage(noteSetId, text, { ignoredAt: new Date() })
    await addPage(noteSetId, text, { imageEditedAt: new Date() })
    await addPage(noteSetId, text, { rescanRequestedAt: new Date() })
    const candidate = await addPage(noteSetId, text)
    const preview = await previewVoiceSuggestions(noteSetId)
    expect(preview?.map((p) => p.fileId)).toEqual([candidate])
    await connectTestDb().update(files).set({
      pageCategory: "cover", pageCategorySource: "manual",
    }).where(eq(files.id, candidate))
    expect(await applyVoiceSuggestions(noteSetId, preview!)).toEqual({ saved: 0, skipped: 1 })
    expect(await connectTestDb().query.files.findFirst({ where: eq(files.id, candidate) }))
      .toMatchObject({ pageCategory: "cover", assignedInstrument: null })
  })

  it("uses the newest OCR and checks organization and sync restrictions", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const fileId = await addPage(noteSetId, "CONCERT MARCH\nCFLUTE")
    const preview = await previewVoiceSuggestions(noteSetId)
    await connectTestDb().insert(stageRuns).values({
      id: createId(), noteSetId, fileId, stage: "extract", status: "done",
      updatedAt: new Date(Date.now() + 60_000),
      result: { ocrText: "CONCERT MARCH\nBbCLARINET", lines: [] },
    })
    expect(await applyVoiceSuggestions(noteSetId, preview!)).toEqual({ saved: 0, skipped: 1 })
    expect((await previewVoiceSuggestions(noteSetId))?.[0]?.voice).toBe("clarinet (Bb)")
    expect(await planVoiceSuggestions(noteSetId, "other-org")).toBeNull()
    await connectTestDb().update(noteSets).set({ externalIngestStatus: "queued" }).where(eq(noteSets.id, noteSetId))
    await expect(applyVoiceSuggestions(noteSetId, preview!)).rejects.toThrow()
  })
})
