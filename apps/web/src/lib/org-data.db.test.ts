import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { sql } from "drizzle-orm"
import * as s from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { createId } from "./ids.js"
import { countOrgRows, deleteOrgRows, orgBusyReason, ORG_ROW_SETS, readOrgBlobIds } from "./org-data.js"

/** One row of the org in every table, and its ids. */
async function seedOrg(orgId: string) {
  const db = connectTestDb()
  const noteSetId = await seedNoteSet({ orgId })
  const fileId = await seedFile({ noteSetId, sourceId: `src-${orgId}`, sourcePageNumber: 1, withStages: true })
  const batchId = createId()
  await db.insert(s.ingestBatches).values({
    id: batchId,
    orgId,
    status: "grouped",
    quietAt: new Date(),
    stagingNoteSetId: noteSetId,
  })
  await db.insert(s.ingestBatchDocuments).values({ id: createId(), batchId, name: "scan.pdf", sortStart: 0 })
  await db.insert(s.stagingSuggestionDismissals).values({ fileId, noteSetId, orgId })
  await db.insert(s.studioVersions).values({
    id: createId(), setId: noteSetId, voice: "v", name: "Voice", source: "manual",
  })
  await db.insert(s.omrJobs).values({ fileId, batchId })
  await db.insert(s.musicMatches).values({ fileId, noteSetId, orgId, score: 31 })
  await db.insert(s.noteExports).values({
    id: createId(), noteSetId, orgId, format: "pdf", status: "ready",
    revision: "test", expiresAt: new Date(), blobId: `download-${orgId}`,
  })
  await db.insert(s.pageGathers).values({ id: createId(), orgId, noteSetId, texts: ["Mambo"], pages: [{ fileId, fromNoteSetId: null }] })
  // A timing found only through its page, and one through its set.
  await db.insert(s.stageTimings).values({ id: createId(), stage: "ocr", fileId, durationMs: 1 })
  await db.insert(s.stageTimings).values({ id: createId(), stage: "analyze", noteSetId, durationMs: 1 })
  await db.insert(s.voiceNameCorrections).values({
    id: createId(),
    orgId,
    noteSetId,
    voiceId: "v",
    instrument: {},
    detectedName: "a",
    previousName: "a",
  })
  await db.insert(s.manualActions).values({ id: createId(), orgId, noteSetId, action: "rename" })
  await db.insert(s.externalSessions).values({ orgId, portal: "styreportalen", storageState: {} })
  await db.insert(s.externalBulkSyncs).values({ orgId, run: {} })
  await db.insert(s.orgInboxes).values({ orgId, token: `t-${orgId}` })
  await db.insert(s.emailDeliveries).values({
    id: createId(),
    orgId,
    toAddress: "noter+t@post.notegruva.no",
    fromAddress: "a@band.no",
    status: "rejected_sender",
    heldFiles: [{ blobId: `hold-${orgId}`, name: "a.pdf", mimeType: "application/pdf", size: 1 }],
  })
  await db.insert(s.orgAllowedSenders).values({ orgId, address: "a@band.no" })
  await db.insert(s.sftpAccounts).values({ orgId, username: `u-${orgId}`, passwordHash: "x" })
  await db.insert(s.orgUsage).values({ orgId })
  await db.insert(s.storageUsage).values({ day: "2026-12-09", orgId, bytes: 1 })
  return { noteSetId, fileId }
}

describe.skipIf(!hasTestDb)("org data", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    await connectTestDb().execute(sql`TRUNCATE TABLE "email_deliveries", "org_inboxes", "org_allowed_senders"`)
  })

  it("finds a row of the org in every table, and deletes all of them and nothing of another org", async () => {
    await seedOrg("gone")
    await seedOrg("kept")
    const kept = await countOrgRows("kept")

    const before = await countOrgRows("gone")
    expect(before.filter((c) => c.rows === 0)).toEqual([])
    expect(before.map((c) => c.table)).toEqual(ORG_ROW_SETS.map((r) => r.table))

    expect(await deleteOrgRows("gone")).toEqual(before)
    expect((await countOrgRows("gone")).every((c) => c.rows === 0)).toBe(true)
    expect(await countOrgRows("kept")).toEqual(kept)
    // A second run finds nothing left and fails on nothing.
    expect((await deleteOrgRows("gone")).every((c) => c.rows === 0)).toBe(true)
  })

  it("counts active Notestudio jobs only for the owning org", async () => {
    const { noteSetId } = await seedOrg("gone")
    await connectTestDb().execute(sql`update studio_versions set status = 'reading' where set_id = ${noteSetId}`)
    expect(await orgBusyReason("gone")).toContain("Notestudio")
    expect(await orgBusyReason("kept")).toBeNull()
  })

  it("reads the ids the org's blobs are keyed by", async () => {
    const { fileId } = await seedOrg("gone")
    await seedOrg("kept")
    const ids = await readOrgBlobIds("gone")
    expect([...ids.downloads]).toEqual(["download-gone"])
    expect([...ids.files]).toEqual([fileId])
    expect([...ids.sources]).toEqual(["src-gone"])
    expect([...ids.held]).toEqual(["hold-gone"])
  })

  it("is busy while a batch is not grouped or a set is uploading", async () => {
    const { noteSetId } = await seedOrg("gone")
    expect(await orgBusyReason("gone")).toBeNull()
    await connectTestDb().insert(s.ingestBatches).values({
      id: createId(),
      orgId: "gone",
      status: "open",
      quietAt: new Date(),
      stagingNoteSetId: noteSetId,
    })
    await connectTestDb().execute(sql`update note_sets set external_ingest_status = 'running' where id = ${noteSetId}`)
    expect(await orgBusyReason("gone")).toBe(
      "1 batch(es) not yet grouped, 1 note set(s) queued or uploading to the archive",
    )
  })
})
