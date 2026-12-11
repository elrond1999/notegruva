import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq, sql } from "drizzle-orm"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet } from "../test/db.js"
import { manualActions, noteSets } from "../db/schema.js"
import { syncSchema } from "../instrumentation.js"

// The real server action against a real database. Only the session and Next's
// request helpers are stubbed.
vi.mock("@/lib/auth", () => ({
  getOrgId: vi.fn(async () => "test-org"),
  getOrganizationName: vi.fn(async () => "Org"),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({})) }))

const { saveAnalyzedMetadata, typedFieldsAfter } = await import("@/lib/typed-metadata")
const { updateNoteSetMetadata } = await import("@/app/notesett/[id]/actions")

const read = (title: string, arrangers: string[] = [], composers: string[] = []) => ({
  title,
  credits: { composers, lyricists: [], arrangers, recordingArtists: [] },
  metadata: {},
})

describe("typedFieldsAfter", () => {
  it("adds the edited field and keeps the earlier ones", () => {
    expect(typedFieldsAfter(["arranger"], { title: "Deilig er jorden" })).toEqual(["title", "arranger"])
  })

  it("gives an emptied title back to the analysis, and keeps an emptied credit", () => {
    expect(typedFieldsAfter(["title"], { title: " " })).toEqual([])
    expect(typedFieldsAfter(null, { composer: [] })).toEqual(["composer"])
  })
})

describe.skipIf(!hasTestDb)("typed title and credits (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  async function seed(): Promise<string> {
    const id = await seedNoteSet({ pipelineStatus: "done" })
    await connectTestDb().update(noteSets).set({ orgId: "test-org" }).where(eq(noteSets.id, id))
    return id
  }
  async function load(id: string) {
    const [row] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, id))
    return row
  }

  it("keeps a typed title and arranger through a re-analysis that reads noise", async () => {
    const id = await seed()
    await updateNoteSetMetadata(id, { title: "Deilig er jorden" })
    await updateNoteSetMetadata(id, { arranger: ["N. N."] })
    const checked = new Date()
    await connectTestDb().update(noteSets).set({ duplicateCheckedAt: checked }).where(eq(noteSets.id, id))

    await saveAnalyzedMetadata(id, "test-org", read("8 d 3 7 - 812", ["Noise"], ["A. B."]))

    // The composer was not typed, so the analysis still fills it.
    expect(await load(id)).toMatchObject({
      title: "Deilig er jorden",
      arranger: ["N. N."],
      composer: ["A. B."],
      duplicateCheckedAt: checked,
    })
  })

  it("still replaces a title nobody typed", async () => {
    const id = await seed()
    await saveAnalyzedMetadata(id, "test-org", read("Frst title"))
    await saveAnalyzedMetadata(id, "test-org", read("First title"))
    expect((await load(id)).title).toBe("First title")
  })

  it("reads the title again after a member emptied it", async () => {
    const id = await seed()
    await updateNoteSetMetadata(id, { title: "Feil" })
    await updateNoteSetMetadata(id, { title: "" })
    await saveAnalyzedMetadata(id, "test-org", read("Bjelleklang"))
    expect((await load(id)).title).toBe("Bjelleklang")
  })

  it("marks fields typed before the column existed, only where the typed value still stands", async () => {
    const db = connectTestDb()
    const [kept, overwritten, untouched] = [await seed(), await seed(), await seed()]
    await db.update(noteSets).set({ title: "Typed", arranger: ["N. N."] }).where(eq(noteSets.id, kept))
    await db.update(noteSets).set({ title: "812 noise" }).where(eq(noteSets.id, overwritten))
    await db.update(noteSets).set({ title: "Read" }).where(eq(noteSets.id, untouched))
    const edit = (noteSetId: string, after: object, minute: number) => ({
      id: `${noteSetId}-${minute}`,
      orgId: "test-org",
      noteSetId,
      action: "set.metadata.edit",
      after,
      createdAt: new Date(Date.UTC(2026, 11, 1, 12, minute)),
    })
    await db.insert(manualActions).values([
      edit(kept, { title: "Typ" }, 1),
      edit(kept, { title: "Typed" }, 2),
      edit(kept, { arranger: ["N. N."] }, 3),
      edit(overwritten, { title: "Typed" }, 1),
    ])
    await db.execute(sql`ALTER TABLE "note_sets" DROP COLUMN "typed_fields"`)

    await syncSchema(db)

    expect([...((await load(kept)).typedFields ?? [])].sort()).toEqual(["arranger", "title"])
    expect((await load(overwritten)).typedFields).toBeNull()
    expect((await load(untouched)).typedFields).toBeNull()
  })
})
