import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { eq } from "drizzle-orm"
import { stageRuns } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { readNoteSetProgress } from "./note-set-progress.js"

describe.skipIf(!hasTestDb)("readNoteSetProgress", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(() => disconnectTestDb())
  beforeEach(() => resetDb())

  it("sends a running page's status only, and a finished page in full", async () => {
    const noteSetId = await seedNoteSet({ orgId: "org-a", title: "Sinfonietta", pipelineStatus: "file_processing" })
    const running = await seedFile({ noteSetId, status: "processing", withStages: true })
    const finished = await seedFile({ noteSetId, status: "done", cleanAnalysis: { rotation: 90 } })
    await seedFile({ noteSetId, status: "pending" })
    await connectTestDb()
      .update(stageRuns)
      .set({ status: "processing" })
      .where(eq(stageRuns.fileId, running))

    const progress = await readNoteSetProgress(noteSetId, "org-a", [running, finished])

    expect(progress.pipelineStatus).toBe("file_processing")
    expect(progress.title).toBe("Sinfonietta")
    expect(progress.pageCount).toBe(3)
    const byId = new Map(progress.pages.map((p) => [p.id, p]))
    expect(byId.get(running)).toEqual({ id: running, status: "processing", activeStage: expect.any(String) })
    expect(byId.get(finished)).toMatchObject({ id: finished, status: "done", cleanAnalysis: { rotation: 90 } })
  })

  it("answers nothing about another set's pages", async () => {
    const mine = await seedNoteSet({ orgId: "org-a" })
    const theirs = await seedNoteSet({ orgId: "org-b" })
    const foreign = await seedFile({ noteSetId: theirs, status: "done" })

    const progress = await readNoteSetProgress(mine, "org-a", [foreign])

    expect(progress.pages).toEqual([])
    expect(progress.pageCount).toBe(0)
  })

  it("reads a set of another org as empty", async () => {
    const theirs = await seedNoteSet({ orgId: "org-b", title: "Not yours" })

    const progress = await readNoteSetProgress(theirs, "org-a", [])

    expect(progress.title).toBeNull()
  })
})
