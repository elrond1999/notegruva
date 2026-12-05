import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { files } from "@/db/schema"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "@/test/db"

// The real server actions. Only the session and Next's request helpers are stubbed.
vi.mock("@/lib/auth", () => ({
  getOrgId: vi.fn(async () => "test-org"),
  getOrganizationName: vi.fn(async () => "Org"),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({})) }))

const { resetFileToAuto, unassignVoicePage, updateAssignedInstrument, updateCoverFile, updatePageCategory } =
  await import("@/app/notesett/[id]/actions")

const OBOE = { name: "oboe", key: "", voice: 1 }

describe.skipIf(!hasTestDb)("taking a page off its voice (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  const read = async (id: string) => {
    const [row] = await connectTestDb().select().from(files).where(eq(files.id, id))
    return row
  }

  /** A page analysis put on the oboe voice. */
  async function seedOboePage() {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const fileId = await seedFile({ noteSetId, status: "done" })
    await connectTestDb()
      .update(files)
      .set({
        pageCategory: "instrument",
        pageCategorySource: "auto",
        assignedInstrument: OBOE,
        assignedInstrumentSource: "auto",
      })
      .where(eq(files.id, fileId))
    return { noteSetId, fileId }
  }

  it("leaves the page with no voice and an empty category of the person's, and stamps the time", async () => {
    const { fileId } = await seedOboePage()
    const before = Date.now()

    await unassignVoicePage(fileId)

    const row = await read(fileId)
    expect(row).toMatchObject({
      pageCategory: null,
      pageCategorySource: "manual",
      assignedInstrument: null,
      assignedInstrumentSource: null,
    })
    expect(row.voiceUnassignedAt?.getTime()).toBeGreaterThanOrEqual(before)
    expect(row.voiceUnassignedAt?.getTime()).toBeLessThanOrEqual(Date.now())
  })

  it("clears the stamp when a person gives the page a voice or a category again", async () => {
    const { noteSetId, fileId } = await seedOboePage()
    const stamp = async () => (await read(fileId)).voiceUnassignedAt

    await unassignVoicePage(fileId)
    await updateAssignedInstrument(fileId, OBOE)
    expect(await read(fileId)).toMatchObject({
      pageCategory: "instrument",
      pageCategorySource: "manual",
      assignedInstrumentSource: "manual",
      voiceUnassignedAt: null,
    })

    await unassignVoicePage(fileId)
    await updatePageCategory(fileId, "cover")
    expect(await stamp()).toBeNull()

    await unassignVoicePage(fileId)
    await updateCoverFile(noteSetId, fileId)
    expect(await stamp()).toBeNull()

    await unassignVoicePage(fileId)
    await resetFileToAuto(fileId)
    expect(await stamp()).toBeNull()
  })

  it("keeps the stamp when the page only loses a voice it does not have", async () => {
    const { fileId } = await seedOboePage()
    await unassignVoicePage(fileId)
    const at = (await read(fileId)).voiceUnassignedAt

    await updateAssignedInstrument(fileId, null)

    expect(at).not.toBeNull()
    expect(await read(fileId)).toMatchObject({ pageCategory: null, pageCategorySource: "manual", voiceUnassignedAt: at })
  })
})
