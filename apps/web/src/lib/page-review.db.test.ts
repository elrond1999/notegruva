import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { eq } from "drizzle-orm"
import { files, noteSets } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { PageNotInSetError, promoteVersion, setPageVerdict } from "./page-review.js"
import { setRescanRequested } from "./rescan.js"

describe.skipIf(!hasTestDb)("page review", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  async function read(id: string) {
    const db = connectTestDb()
    const [row] = await db.select().from(files).where(eq(files.id, id))
    return row
  }

  it("keeps one verdict per page and says what changed", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })

    expect(await setPageVerdict({ noteSetId: set, fileId: page, verdict: "rescan", by: "a@x.no" })).toEqual({
      ignoredChanged: false,
      rescanChanged: true,
    })
    expect(await setPageVerdict({ noteSetId: set, fileId: page, verdict: "approved", by: "b@x.no" })).toEqual({
      ignoredChanged: false,
      rescanChanged: true,
    })
    let row = await read(page)
    expect([row?.pageApprovedBy, row?.rescanRequestedAt, row?.ignoredAt]).toEqual(["b@x.no", null, null])

    expect(await setPageVerdict({ noteSetId: set, fileId: page, verdict: "ignored", by: "b@x.no" })).toEqual({
      ignoredChanged: true,
      rescanChanged: false,
    })
    row = await read(page)
    expect(row?.pageApprovedAt).toBeNull()
    expect(row?.ignoredAt).not.toBeNull()
  })

  it("never marks an older version for rescan, and only touches the set's own pages", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const other = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    const dup = await seedFile({ noteSetId: set, status: "done" })
    await connectTestDb().update(files).set({ duplicateOfId: page }).where(eq(files.id, dup))

    await setPageVerdict({ noteSetId: set, fileId: dup, verdict: "rescan", by: null })
    expect((await read(dup))?.rescanRequestedAt).toBeNull()
    await expect(setPageVerdict({ noteSetId: other, fileId: page, verdict: "approved", by: null })).rejects.toThrow(
      PageNotInSetError,
    )
  })

  it("approving a version takes the approval and rescan mark off the page's other versions", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    const older = await seedFile({ noteSetId: set, status: "done" })
    const blank = await seedFile({ noteSetId: set, status: "done" })
    const elsewhere = await seedFile({ noteSetId: set, status: "done" })
    const db = connectTestDb()
    await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, older))
    await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, blank))
    await setPageVerdict({ noteSetId: set, fileId: blank, verdict: "ignored", by: null })
    await setPageVerdict({ noteSetId: set, fileId: elsewhere, verdict: "approved", by: null })

    await setPageVerdict({ noteSetId: set, fileId: page, verdict: "approved", by: "a@x.no" })
    await setPageVerdict({ noteSetId: set, fileId: older, verdict: "approved", by: "b@x.no" })
    expect((await read(page))?.pageApprovedAt).toBeNull()
    expect((await read(older))?.pageApprovedBy).toBe("b@x.no")
    // Another page's approval and an ignored version are left alone.
    expect((await read(elsewhere))?.pageApprovedAt).not.toBeNull()
    expect((await read(blank))?.ignoredAt).not.toBeNull()

    await setPageVerdict({ noteSetId: set, fileId: page, verdict: "rescan", by: null })
    expect((await read(older))?.pageApprovedAt).toBeNull()
    expect(await setPageVerdict({ noteSetId: set, fileId: older, verdict: "approved", by: null })).toEqual({
      ignoredChanged: false,
      rescanChanged: true,
    })
    expect((await read(page))?.rescanRequestedAt).toBeNull()
  })

  it("the version taken into use is the only one that keeps an approval", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    const older = await seedFile({ noteSetId: set, status: "done" })
    const db = connectTestDb()
    await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, older))
    await setPageVerdict({ noteSetId: set, fileId: page, verdict: "approved", by: null })

    await db.transaction((tx) => promoteVersion(tx, older, page))
    expect((await read(page))?.pageApprovedAt).toBeNull()
    expect((await read(older))?.duplicateOfId).toBeNull()
  })

  // The lightbox saves a pick as it is made: Enter on an older version sends
  // the pick and then the approval, and going back sends the page's own
  // verdict again (chooseVersion in lightbox.tsx).
  it("a pick, its approval, and the way back leave the page as it was", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    const older = await seedFile({ noteSetId: set, status: "done" })
    const db = connectTestDb()
    await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, older))
    await setPageVerdict({ noteSetId: set, fileId: page, verdict: "approved", by: "a@x.no" })

    await db.transaction((tx) => promoteVersion(tx, older, page))
    await setPageVerdict({ noteSetId: set, fileId: older, verdict: "approved", by: "a@x.no" })
    expect(await read(older)).toMatchObject({ duplicateOfId: null, pageApprovedBy: "a@x.no" })
    expect(await read(page)).toMatchObject({ duplicateOfId: older, pageApprovedAt: null })

    await db.transaction((tx) => promoteVersion(tx, page, older))
    await setPageVerdict({ noteSetId: set, fileId: page, verdict: "approved", by: "a@x.no" })
    expect(await read(page)).toMatchObject({ duplicateOfId: null, pageApprovedBy: "a@x.no" })
    expect(await read(older)).toMatchObject({ duplicateOfId: page, pageApprovedAt: null })
  })

  it("stamps the version a person picked, and only that one", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    const older = await seedFile({ noteSetId: set, status: "done" })
    const db = connectTestDb()
    await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, older))

    await db.transaction((tx) => promoteVersion(tx, older, page))
    expect((await read(older))?.versionPickedAt).not.toBeNull()

    await db.transaction((tx) => promoteVersion(tx, page, older))
    expect((await read(page))?.versionPickedAt).not.toBeNull()
    expect((await read(older))?.versionPickedAt).toBeNull()

    // In use because the other one was ignored, not because it was picked.
    await setPageVerdict({ noteSetId: set, fileId: page, verdict: "ignored", by: "a@x.no" })
    expect(await read(older)).toMatchObject({ duplicateOfId: null, versionPickedAt: null })
  })

  // lib/later-scan.ts: on a re-run only a scan made after the mark replaces a
  // marked page, so a mark left on the demoted page would undo the pick.
  it("taking an older version into use spends the page's rescan mark, a newer scan leaves it", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    const older = await seedFile({ noteSetId: set, status: "done" })
    const newer = await seedFile({ noteSetId: set, status: "done" })
    const db = connectTestDb()
    const at = new Date(Date.now() - 60_000)
    await db.update(files).set({ rescanRequestedAt: at, rescanRequestedBy: "a@x.no" }).where(eq(files.id, page))
    await db.update(files).set({ duplicateOfId: page, createdAt: new Date(at.getTime() - 60_000) }).where(eq(files.id, older))
    await db.update(files).set({ duplicateOfId: page, createdAt: new Date(at.getTime() + 30_000) }).where(eq(files.id, newer))

    await db.transaction((tx) => promoteVersion(tx, newer, page))
    expect(await read(page)).toMatchObject({ duplicateOfId: newer, rescanRequestedAt: at, rescanRequestedBy: "a@x.no" })

    await db.transaction((tx) => promoteVersion(tx, page, newer))
    await db.transaction((tx) => promoteVersion(tx, older, page))
    expect(await read(page)).toMatchObject({ duplicateOfId: older, rescanRequestedAt: null, rescanRequestedBy: null })
  })

  it("the version taken into use of a page taken off its voice is off it too, from the same moment", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    const older = await seedFile({ noteSetId: set, status: "done" })
    const db = connectTestDb()
    const at = new Date(Date.now() - 60_000)
    await db
      .update(files)
      .set({ pageCategory: null, pageCategorySource: "manual", voiceUnassignedAt: at })
      .where(eq(files.id, page))
    await db.update(files).set({ duplicateOfId: page }).where(eq(files.id, older))

    await db.transaction((tx) => promoteVersion(tx, older, page))

    expect(await read(older)).toMatchObject({
      duplicateOfId: null,
      pageCategory: null,
      pageCategorySource: "manual",
      voiceUnassignedAt: at,
    })
  })

  it("a rescan of the whole voice takes the place of page approvals", async () => {
    const set = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedFile({ noteSetId: set, status: "done" })
    await setPageVerdict({ noteSetId: set, fileId: page, verdict: "approved", by: null })
    await setRescanRequested({ noteSetId: set, fileIds: [page], requested: true, by: null })
    const row = await read(page)
    expect([row?.pageApprovedAt, row?.rescanRequestedAt === null]).toEqual([null, false])
  })
})

describe.skipIf(!hasTestDb)("ignoring one version of a page", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  /** A page with an older scan and a third one, all in one voice. */
  async function seedGroup() {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done", storageMode: "local" })
    const used = await seedFile({ noteSetId, status: "done", sortOrder: 7 })
    const second = await seedFile({ noteSetId, status: "done" })
    const third = await seedFile({ noteSetId, status: "done" })
    const assignedInstrument = { name: "Trumpet", key: "Bb", voice: 2 }
    await db
      .update(files)
      .set({ pageCategory: "instrument", assignedInstrument })
      .where(eq(files.id, used))
    await db.update(files).set({ duplicateOfId: used }).where(eq(files.id, second))
    await db.update(files).set({ duplicateOfId: used }).where(eq(files.id, third))
    return { db, noteSetId, used, second, third, assignedInstrument }
  }

  const ignore = (noteSetId: string, fileId: string, useInstead?: string) =>
    setPageVerdict({ noteSetId, fileId, verdict: "ignored", by: "a@b.no", useInstead })

  it("leaves the page in the set when the version it uses is ignored", async () => {
    const { db, noteSetId, used, second, third, assignedInstrument } = await seedGroup()
    await ignore(noteSetId, used)

    const rows = await db.query.files.findMany({ where: eq(files.noteSetId, noteSetId) })
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(used)).toMatchObject({ duplicateOfId: second })
    expect(byId.get(used)?.ignoredAt).not.toBeNull()
    expect(byId.get(third)).toMatchObject({ duplicateOfId: second, ignoredAt: null })
    expect(byId.get(second)).toMatchObject({
      duplicateOfId: null,
      ignoredAt: null,
      pageCategory: "instrument",
      assignedInstrument,
      sortOrder: 7,
    })
  })

  it("uses the version the reviewer picked", async () => {
    const { db, noteSetId, used, third } = await seedGroup()
    await ignore(noteSetId, used, third)
    const row = await db.query.files.findFirst({ where: eq(files.id, third) })
    expect(row?.duplicateOfId).toBeNull()
    expect(row?.versionPickedAt).not.toBeNull()
  })

  async function usedBy(id: string) {
    const row = await connectTestDb().query.files.findFirst({ where: eq(files.id, id) })
    return row?.duplicateOfId
  }

  it("does not take a version from another page in its place", async () => {
    const { noteSetId, used, second } = await seedGroup()
    const otherPage = await seedFile({ noteSetId, status: "done" })
    await ignore(noteSetId, used, otherPage)
    expect(await usedBy(second)).toBeNull()
    expect(await usedBy(otherPage)).toBeNull()
    expect(await usedBy(used)).toBe(second)
  })

  it("does not promote a version that was ignored or unlinked since", async () => {
    const { db, noteSetId, used, second } = await seedGroup()
    await ignore(noteSetId, second)
    await db.transaction((tx) => promoteVersion(tx, second, used))
    expect(await usedBy(used)).toBeNull()
    expect(await usedBy(second)).toBe(used)

    const otherPage = await seedFile({ noteSetId, status: "done" })
    await db.transaction((tx) => promoteVersion(tx, otherPage, used))
    expect(await usedBy(used)).toBeNull()
  })

  it("moves the cover along with the page", async () => {
    const { db, noteSetId, used, second } = await seedGroup()
    await db.update(noteSets).set({ coverFileId: used }).where(eq(noteSets.id, noteSetId))
    await ignore(noteSetId, used)
    const set = await db.query.noteSets.findFirst({ where: eq(noteSets.id, noteSetId) })
    expect(set?.coverFileId).toBe(second)
  })

  it("finds a version further down a chain of duplicates", async () => {
    const { db, noteSetId, used, second, third } = await seedGroup()
    await db.update(files).set({ duplicateOfId: second }).where(eq(files.id, third))
    await ignore(noteSetId, second)
    await ignore(noteSetId, used)

    const rows = await db.query.files.findMany({ where: eq(files.noteSetId, noteSetId) })
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(third)?.duplicateOfId).toBeNull()
    expect(byId.get(used)?.duplicateOfId).toBe(third)
    expect(byId.get(second)?.duplicateOfId).toBe(third)
  })

  it("changes nothing else when an older version is ignored", async () => {
    const { db, noteSetId, used, second, third } = await seedGroup()
    await ignore(noteSetId, second)
    const rows = await db.query.files.findMany({ where: eq(files.noteSetId, noteSetId) })
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(used)).toMatchObject({ duplicateOfId: null, ignoredAt: null })
    expect(byId.get(third)).toMatchObject({ duplicateOfId: used, ignoredAt: null })
    expect(byId.get(second)?.ignoredAt).not.toBeNull()
  })

  it("takes the page out only when every version is ignored, and brings it back with one", async () => {
    const { db, noteSetId, used, second, third } = await seedGroup()
    await ignore(noteSetId, used)
    await ignore(noteSetId, second)
    await ignore(noteSetId, third)
    const live = await db.query.files.findMany({ where: eq(files.noteSetId, noteSetId) })
    expect(live.filter((r) => !r.duplicateOfId && !r.ignoredAt)).toHaveLength(0)

    await setPageVerdict({ noteSetId, fileId: used, verdict: null, by: null })
    const after = await db.query.files.findMany({ where: eq(files.noteSetId, noteSetId) })
    expect(after.filter((r) => !r.duplicateOfId && !r.ignoredAt).map((r) => r.id)).toEqual([used])
  })
})
