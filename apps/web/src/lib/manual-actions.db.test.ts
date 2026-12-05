import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { asc, eq } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { files, manualActions, noteSets, stageRuns } from "../db/schema.js"
import { createId } from "./ids.js"

// The real server actions against a real database. Only the WorkOS session
// and Next's request helpers are stubbed.
const getOrgId = vi.fn<() => Promise<string>>()
vi.mock("@/lib/auth", () => ({ getOrgId, getOrganizationName: vi.fn(async () => "Org") }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth: vi.fn(async () => ({ user: { email: "member@band.test" } })),
}))

const { observe, recordManualAction, MANUAL_ACTIONS } = await import("./manual-actions.js")
const { updateAssignedInstrument, updateNoteSetMetadata, ignoreFile } = await import("../app/notesett/[id]/actions.js")
const { deleteNoteSet } = await import("../app/actions.js")

const FLUTE = { name: "flute", key: "C", voice: 1 }
const CLARINET = { name: "clarinet", key: "Bb", voice: 2 }

describe("MANUAL_ACTIONS", () => {
  it("has no name twice", () => {
    expect(new Set(MANUAL_ACTIONS).size).toBe(MANUAL_ACTIONS.length)
  })
})

describe.skipIf(!hasTestDb)("manual action log (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(disconnectTestDb)
  beforeEach(async () => {
    await resetDb()
    getOrgId.mockReset()
    getOrgId.mockResolvedValue("org-a")
  })

  const rows = () => connectTestDb().select().from(manualActions).orderBy(asc(manualActions.createdAt))

  /** A set with one analyzed page: the machine said flute. */
  async function seedAnalyzedPage() {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ orgId: "org-a", title: "Gammel tittel", pipelineStatus: "done" })
    const fileId = await seedFile({ noteSetId, status: "done" })
    await db
      .update(files)
      .set({
        pageCategory: "instrument",
        pageCategorySource: "auto",
        assignedInstrument: FLUTE,
        assignedInstrumentSource: "auto",
      })
      .where(eq(files.id, fileId))
    await db.insert(stageRuns).values([
      {
        id: createId(),
        stage: "extract",
        fileId,
        noteSetId,
        status: "done",
        result: { ocrText: "2nd Bb Clarinet\nGammel tittel\nArr. N. N." },
      },
      {
        id: createId(),
        stage: "analyze",
        noteSetId,
        status: "done",
        result: { title: "Gammel tittel", source: "heuristic", pages: [{ fileId, instrument: "flute", key: "C", voice: 1 }] },
      },
    ])
    return { noteSetId, fileId }
  }

  it("makes a hidden version a page of its own when a person places it on a voice", async () => {
    // Page 1 of Trombone 2 hidden as a copy of page 1 of Trombone 1.
    const { noteSetId, fileId: inUse } = await seedAnalyzedPage()
    const hidden = await seedFile({ noteSetId, status: "done" })
    await connectTestDb().update(files).set({ duplicateOfId: inUse }).where(eq(files.id, hidden))

    await updateAssignedInstrument(hidden, CLARINET)

    const [moved] = await connectTestDb().select().from(files).where(eq(files.id, hidden))
    expect(moved).toMatchObject({
      duplicateOfId: null,
      assignedInstrument: { name: "clarinet", key: "Bb", voice: 2 },
      assignedInstrumentSource: "manual",
      pageCategory: "instrument",
    })
    const [page] = await connectTestDb().select().from(files).where(eq(files.id, inUse))
    expect(page).toMatchObject({ assignedInstrument: FLUTE, assignedInstrumentSource: "auto" })
    const [row] = await rows()
    expect(row.after).toMatchObject({ unlinkedFrom: inUse })
  })

  it("keeps the old value, the new value and what the machine read when a page changes voice", async () => {
    const { noteSetId, fileId } = await seedAnalyzedPage()

    await updateAssignedInstrument(fileId, CLARINET)

    const [row] = await rows()
    expect(row).toMatchObject({
      action: "page.voice.set",
      orgId: "org-a",
      noteSetId,
      fileIds: [fileId],
    })
    expect(row.before).toMatchObject({
      pagesTotal: 1,
      set: { title: "Gammel tittel" },
      pages: [{ id: fileId, assignedInstrument: FLUTE, assignedInstrumentSource: "auto" }],
    })
    expect(row.after).toMatchObject({ instrument: { name: "clarinet", key: "Bb", voice: 2 } })
    expect(row.machine).toMatchObject({
      set: null,
      pages: { [fileId]: { analysis: { instrument: "flute" }, ocrTop: ["2nd Bb Clarinet", "Gammel tittel", "Arr. N. N."] } },
    })
  })

  it("records a title edit with the title it replaced", async () => {
    const { noteSetId } = await seedAnalyzedPage()

    await updateNoteSetMetadata(noteSetId, { title: "Ny tittel" })

    const [row] = await rows()
    expect(row.action).toBe("set.metadata.edit")
    expect(row.before).toMatchObject({ set: { title: "Gammel tittel" } })
    expect(row.after).toEqual({ title: "Ny tittel" })
    // An action about the whole set keeps the analysis' answer for the set, without its pages.
    expect(row.machine).toEqual({ set: { title: "Gammel tittel", source: "heuristic" }, pages: {} })
  })

  it("reads an analysis result without a page list as no answer for the page", async () => {
    const { noteSetId, fileId } = await seedAnalyzedPage()
    await connectTestDb().update(stageRuns).set({ result: { title: "x", pages: "odd" } }).where(eq(stageRuns.stage, "analyze"))

    const seen = await observe(noteSetId, [fileId])

    expect(seen?.machine.pages[fileId].analysis).toBeNull()
  })

  it("outlives the set it is about", async () => {
    const { noteSetId, fileId } = await seedAnalyzedPage()
    await ignoreFile(fileId)

    await deleteNoteSet(noteSetId)

    expect(await connectTestDb().select().from(noteSets)).toEqual([])
    expect((await rows()).map((r) => r.action)).toEqual(["page.ignore", "set.delete"])
  })

  it("records nothing when the action is refused", async () => {
    const { fileId } = await seedAnalyzedPage()
    getOrgId.mockResolvedValue("org-b")

    await expect(ignoreFile(fileId)).rejects.toThrow()

    expect(await rows()).toEqual([])
  })

  it("never stores who did it", async () => {
    const { noteSetId, fileId } = await seedAnalyzedPage()
    await updateAssignedInstrument(fileId, CLARINET)
    await updateNoteSetMetadata(noteSetId, { title: "Ny tittel" })

    expect(JSON.stringify(await rows())).not.toContain("member@band.test")
  })

  it("does not throw when the set is not there", async () => {
    const seen = await observe("no-such-set", ["no-such-page"])
    await recordManualAction({ action: "set.reanalyze", orgId: "org-a", noteSetId: "no-such-set", seen })

    const [row] = await rows()
    expect(row.before).toMatchObject({ set: null, pages: [], pagesTotal: 0 })
  })
})
