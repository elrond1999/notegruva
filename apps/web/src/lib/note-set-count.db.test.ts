import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"

const { countSyncedNoteSets, countScannedPages, readHeaderStats } = await import("./note-set-count.js")

const HOUR = 60 * 60 * 1000

/** A processed set with one page, uploaded an hour from now so the sync is
 *  newer than the page. */
async function seedPublished(overrides: Parameters<typeof seedNoteSet>[0] = {}): Promise<string> {
  const id = await seedNoteSet({
    pipelineStatus: "done",
    externalIngestStatus: "done",
    externalIngestedAt: new Date(Date.now() + HOUR),
    ...overrides,
  })
  await seedFile({ noteSetId: id })
  return id
}

describe.skipIf(!hasTestDb)("countSyncedNoteSets", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("counts the org's published sets only", async () => {
    await seedPublished()
    await seedPublished()
    await seedPublished({ orgId: "other-org" })
    await expect(countSyncedNoteSets("test-org")).resolves.toBe(2)
  })

  it("leaves out a set that is uploading again", async () => {
    await seedPublished()
    await seedPublished({ externalIngestStatus: "running" })
    await seedPublished({ externalIngestStatus: "queued" })
    await expect(countSyncedNoteSets("test-org")).resolves.toBe(1)
  })

  it("leaves out a set that got pages after its upload", async () => {
    await seedPublished()
    await seedPublished({ externalIngestedAt: new Date(Date.now() - HOUR) })
    await seedPublished({ pagesAddedAt: new Date(Date.now() + 2 * HOUR) })
    await expect(countSyncedNoteSets("test-org")).resolves.toBe(1)
  })

  it("leaves out a set that waits for review", async () => {
    await seedPublished()
    await seedPublished({ reviewReason: "no_title" })
    await expect(countSyncedNoteSets("test-org")).resolves.toBe(1)
  })
})

describe.skipIf(!hasTestDb)("countScannedPages", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("counts every page of the org's sets, published or not", async () => {
    const published = await seedPublished()
    await seedFile({ noteSetId: published })
    const inWork = await seedNoteSet()
    await seedFile({ noteSetId: inWork })
    await seedPublished({ orgId: "other-org" })
    await expect(countScannedPages("test-org")).resolves.toBe(3)
  })

  it("is zero for an org with no pages", async () => {
    await seedNoteSet()
    await expect(countScannedPages("test-org")).resolves.toBe(0)
  })

  it("comes together with the published count", async () => {
    await seedPublished()
    const inWork = await seedNoteSet()
    await seedFile({ noteSetId: inWork })
    await expect(readHeaderStats("test-org")).resolves.toEqual({ published: 1, pages: 2 })
  })
})
