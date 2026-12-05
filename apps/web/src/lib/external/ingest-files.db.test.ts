import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedFile, seedNoteSet } from "../../test/db.js"
import { files } from "../../db/schema.js"
import { hasPartToSend } from "./ingest-files.js"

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
