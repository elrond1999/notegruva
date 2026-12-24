import { describe, it, expect, beforeEach, afterAll, vi } from "vitest"
import { eq, sql } from "drizzle-orm"
import { createId } from "./ids.js"
import { stageRuns } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"

// The parse of a page is kept in memory between calls (2026-12-16: a set page
// re-parsed the whole staging area on every render). These tests prove a kept
// parse is used again, and that a new reading is never hidden behind it.

const parseStage = await import("@notegruva/core/pipeline/stages/parse-stage")
const executeParseStage = vi.spyOn(parseStage, "executeParseStage")
const { readPageEvidence, clearPageEvidenceCache } = await import("./staged-page-evidence.js")

const reading = (title: string) => {
  const lines = [{ text: title, height: 60, centerY: 80, centerX: 1000 }]
  return { ocrText: title, lines, rawLines: lines, pageHeight: 3000, staffWidth: 0.8 }
}

async function seedReadPage(title: string): Promise<string> {
  const noteSetId = await seedNoteSet()
  const fileId = await seedFile({ noteSetId, status: "done" })
  await connectTestDb()
    .insert(stageRuns)
    .values({ id: createId(), stage: "extract", fileId, noteSetId, status: "done", result: reading(title) })
  return fileId
}

const parsedCount = () => executeParseStage.mock.calls.reduce((n, [input]) => n + input.files.length, 0)

describe.skipIf(!hasTestDb)("readPageEvidence keeps each page's parse", () => {
  beforeEach(async () => {
    await resetDb()
    clearPageEvidenceCache()
    executeParseStage.mockClear()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })

  it("limits headers to 12 short distinct lines, including raw OCR in the top 22%", async () => {
    const page = await seedReadPage("Header")
    const line = (text: string, centerY: number) => ({ text, centerY, centerX: 100, height: 20 })
    const extra = Array.from({ length: 13 }, (_, i) => line(`Line ${i}`, 120 + i))
    const result = {
      ...reading("Header"),
      lines: [line(" Header ", 20), line("Body", 661), line("x".repeat(121), 50)],
      rawLines: [line("Header", 20), line("Boundary", 660), ...extra],
    }
    await connectTestDb().update(stageRuns).set({ result }).where(eq(stageRuns.fileId, page))
    expect((await readPageEvidence([page])).get(page)?.headerLines).toEqual([
      "Header", "Boundary", ...extra.slice(0, 10).map((l) => l.text),
    ])
  })

  it("uses stored text for older extracts without coordinates", async () => {
    const page = await seedReadPage("Header")
    const result = { ocrText: "  Title  \nTitle\n\nSecond line" }
    await connectTestDb().update(stageRuns).set({ result }).where(eq(stageRuns.fileId, page))
    expect((await readPageEvidence([page])).get(page)?.headerLines).toEqual(["Title", "Second line"])
  })

  it("parses a page once and reads it from memory after that", async () => {
    const page = await seedReadPage("Loch Lomond")
    const first = await readPageEvidence([page])
    const again = await readPageEvidence([page])
    expect(again.get(page)).toEqual(first.get(page))
    expect(parsedCount()).toBe(1)
  })

  it("parses again when the page gets a new reading", async () => {
    const page = await seedReadPage("Loch Lomond")
    const before = await readPageEvidence([page])
    await connectTestDb()
      .update(stageRuns)
      .set({ result: reading("Danny Boy"), updatedAt: new Date(Date.now() + 60_000) })
      .where(eq(stageRuns.fileId, page))
    const after = await readPageEvidence([page])
    expect(after.get(page)?.title).not.toEqual(before.get(page)?.title)
    expect(parsedCount()).toBe(2)
  })

  it("reads the staff width fresh, which the music pass writes without a new updatedAt", async () => {
    const page = await seedReadPage("Loch Lomond")
    expect((await readPageEvidence([page])).get(page)?.staffWidth).toBe(0.8)
    await connectTestDb()
      .update(stageRuns)
      .set({ result: sql`jsonb_set(${stageRuns.result}, '{staffWidth}', '0.6'::jsonb)` })
      .where(eq(stageRuns.fileId, page))
    expect((await readPageEvidence([page])).get(page)?.staffWidth).toBe(0.6)
    expect(parsedCount()).toBe(1)
  })
})
