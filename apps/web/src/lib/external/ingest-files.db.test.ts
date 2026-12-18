import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedFile, seedNoteSet } from "../../test/db.js"
import { files } from "../../db/schema.js"
import { hasPartToSend, selectIngestFileRows } from "./ingest-files.js"
import { planNotefils } from "./styreportalen/notefil-plan.js"

const clarinet = (voice: number) => ({ group: "clarinet", name: "clarinet", key: "Bb", voice })

async function voicePage(noteSetId: string, voice: number, approved: boolean): Promise<string> {
  const id = await seedFile({ noteSetId, status: "done", cleanedBlobUrl: "cleaned" })
  await connectTestDb()
    .update(files)
    .set({
      pageCategory: "instrument",
      assignedInstrument: clarinet(voice),
      pageApprovedAt: approved ? new Date() : null,
    })
    .where(eq(files.id, id))
  return id
}

describe.skipIf(!hasTestDb)("hasPartToSend", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("sends nothing with approved when no page is approved", async () => {
    const set = await seedNoteSet({ orgId: "org-a", title: "Yuletide festival" })
    await voicePage(set, 1, false)
    await voicePage(set, 2, false)
    expect(await hasPartToSend(set, "approved")).toBe(false)
    expect(await hasPartToSend(set, "all")).toBe(true)
  })

  it("sends with approved once a voice has one approved page, beside a leftover", async () => {
    const set = await seedNoteSet({ orgId: "org-a", title: "Yuletide festival" })
    await voicePage(set, 1, true)
    await voicePage(set, 1, false)
    expect(await hasPartToSend(set, "approved")).toBe(true)
  })
})

describe.skipIf(!hasTestDb)("selectIngestFileRows", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  async function orderedPage(noteSetId: string, sortOrder: number, pageOrder: Record<string, unknown>): Promise<string> {
    const id = await seedFile({
      noteSetId,
      status: "done",
      cleanedBlobUrl: "cleaned",
      sortOrder,
      cleanAnalysis: { pageOrder },
    })
    await connectTestDb()
      .update(files)
      .set({ pageCategory: "instrument", assignedInstrument: clarinet(1) })
      .where(eq(files.id, id))
    return id
  }

  it("loads what the page order reads, so the plan puts a voice in the shown order", async () => {
    const set = await seedNoteSet({ orgId: "org-a", title: "Yuletide festival" })
    // Scanned back side first: page 2 has the lower sort order.
    const back = await orderedPage(set, 1, { page: 2 })
    const front = await orderedPage(set, 2, { first: true })

    const rows = await selectIngestFileRows(set)
    expect(rows.map((r) => r.id)).toEqual([back, front])
    expect(rows.map((r) => r.analysis?.pageOrder)).toEqual([{ page: 2 }, { first: true }])

    const plans = planNotefils(
      rows.map((r) => ({
        fileId: r.id,
        pageCategory: r.pageCategory,
        assignedInstrument: r.assignedInstrument,
        sortOrder: r.sortOrder,
        contentHash: r.id,
        analysis: r.analysis,
      })),
    )
    expect(plans[0].files.map((f) => f.fileId)).toEqual([front, back])
  })
})
