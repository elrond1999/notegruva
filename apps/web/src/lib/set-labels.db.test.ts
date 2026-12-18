import { afterAll, beforeEach, describe, expect, it } from "vitest"
import { eq } from "drizzle-orm"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db"
import { noteSets, stageRuns } from "../db/schema"
import { loadSetLabels } from "./set-labels"
import { listPickableSets } from "./pickable-sets"

describe.skipIf(!hasTestDb)("shared note set labels", () => {
  beforeEach(resetDb)
  afterAll(disconnectTestDb)
  it("finds both editions after OCR fallback and keeps manual credits and tenant boundaries", async () => {
    const db = connectTestDb()
    const id = await seedNoteSet({title: "$00x2pp22mF F", arranger: ["; A. Name)", ")"]})
    const other = await seedNoteSet({title: "Example song", arranger: [": Editor"], typedFields: ["arranger"]})
    const privateId = await seedNoteSet({orgId: "other", title: "Example song"})
    const pieces = []
    for (let i = 0; i < 2; i++) {
      const fileId = await seedFile({noteSetId: id, status: "done", originalName: "Example Song scan.pdf"})
      await db.insert(stageRuns).values({ id: fileId, noteSetId: id, fileId, stage: "extract", status: "done", result: {ocrText: "EXAMPLE SONG"} })
      pieces.push({fileIds: [fileId], titleGuess: "Stray", confidence: 0.9})
    }
    await db.update(noteSets).set({splitSuggestion: {pieces, detectedAt: new Date().toISOString()}}).where(eq(noteSets.id, id))
    const labels = await loadSetLabels("test-org", [id, other, privateId])
    expect(labels.has(privateId)).toBe(false)
    expect(labels.get(id)).toMatchObject({ title: "Example song", arranger: ["A. Name"] })
    expect(labels.get(other)?.arranger).toEqual([": Editor"])
    const choices = await listPickableSets("test-org")
    expect(choices).toHaveLength(2)
    expect(choices.find(c => c.id === id)?.versionLabel).toContain("2 sider")
    expect(choices.every(c => c.title === "Example song" && c.versionLabel)).toBe(true)
    expect((await db.query.noteSets.findFirst({where: eq(noteSets.id, id)}))?.title).toBe("$00x2pp22mF F")
  })
})
