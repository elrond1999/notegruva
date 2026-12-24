import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { files, noteSets, stageRuns } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { commitDraft, type CommitOutcome } from "./commit-draft.js"
import { linkVersion, loadSetDraft } from "./set-draft.js"

// What a person does meanwhile goes through the real actions.
vi.mock("@/lib/auth", () => ({
  getOrgId: vi.fn(async () => "test-org"),
  getOrganizationName: vi.fn(async () => "Org"),
}))
vi.mock("@/lib/org-plan", () => ({ assertCanCreateNoteSet: async () => {} }))
vi.mock("@/lib/ingest-kick", () => ({ analyzeWhenStill: vi.fn(), kickReadyCheck: vi.fn(), kickProcessing: vi.fn() }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({ user: { email: "a@x.no" } })) }))

const { swapDuplicatePrimary, updateAssignedInstrument, updatePageCategory } = await import("@/app/notesett/[id]/actions")
const { setPageVerdict } = await import("./page-review.js")
const { movePages } = await import("./note-set-split.js")

const TRUMPET = { name: "Trumpet", key: "Bb", voice: 2 }
const FLUTE = { name: "Flute", key: "C", voice: 1 }
const SCAN = { isBlank: false, note: "æ 'x' \"y\"" }
const LONG_AGO = new Date("2026-12-01T12:00:00Z")

describe.skipIf(!hasTestDb)("storing what an analysis found (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  /** A set with a result, whose new run has just read its pages. */
  async function openRun(pages = 2) {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "analyzing", analyzedAt: LONG_AGO, title: "Before" })
    const ids: string[] = []
    for (let i = 0; i < pages; i++) ids.push(await seedFile({ noteSetId, status: "done", sortOrder: i, cleanAnalysis: SCAN }))
    await db
      .update(files)
      .set({ pageCategory: "instrument", pageCategorySource: "auto", assignedInstrument: TRUMPET, assignedInstrumentSource: "auto", updatedAt: LONG_AGO })
      .where(eq(files.noteSetId, noteSetId))
    const runId = `run-${noteSetId}`
    await db.insert(stageRuns).values({ id: runId, stage: "analyze", noteSetId, status: "processing" })
    const draft = await loadSetDraft(noteSetId, "test-org")
    for (const page of draft.pages.values()) {
      Object.assign(page, { pageCategory: "instrument", pageCategorySource: "auto", assignedInstrument: FLUTE, assignedInstrumentSource: "auto" })
    }
    const commit = (): Promise<CommitOutcome> =>
      commitDraft(draft, runId, async (tx) => {
        await tx.update(noteSets).set({ title: "After", pipelineStatus: "done" }).where(eq(noteSets.id, noteSetId))
      })
    return { noteSetId, ids, draft, runId, commit }
  }
  const read = async (id: string) => (await connectTestDb().select().from(files).where(eq(files.id, id)))[0]
  const readSet = async (id: string) => (await connectTestDb().select().from(noteSets).where(eq(noteSets.id, id)))[0]

  it("changes nothing before the end, and then the pages and the set at once", async () => {
    const { noteSetId, ids, commit } = await openRun()
    expect(await read(ids[0])).toMatchObject({ assignedInstrument: TRUMPET })

    expect(await commit()).toBe("written")

    for (const id of ids) {
      // The page's image did not change, and `updated_at` is its version.
      expect(await read(id)).toMatchObject({ assignedInstrument: FLUTE, updatedAt: LONG_AGO })
    }
    expect(await readSet(noteSetId)).toMatchObject({ title: "After" })
  })

  it("stores every kind of value as it was in the draft", async () => {
    const { ids, draft, commit } = await openRun(3)
    const [cover, off, older] = ids
    const at = new Date("2026-12-22T10:11:12.345Z")
    Object.assign(draft.pages.get(cover) ?? {}, {
      pageCategory: "cover",
      assignedInstrument: null,
      assignedInstrumentSource: null,
      cleanAnalysis: { ...SCAN, pageOrder: { label: "1" } },
      sortOrder: 12,
    })
    Object.assign(draft.pages.get(off) ?? {}, { ignoredAt: at, ignoredSource: "auto" })
    linkVersion(draft, older, cover)

    expect(await commit()).toBe("written")

    expect(await read(cover)).toMatchObject({
      pageCategory: "cover",
      pageCategorySource: "auto",
      assignedInstrument: null,
      assignedInstrumentSource: null,
      cleanAnalysis: { ...SCAN, pageOrder: { label: "1" } },
      sortOrder: 12,
    })
    expect(await read(off)).toMatchObject({ ignoredAt: at, ignoredSource: "auto" })
    expect(await read(older)).toMatchObject({ duplicateOfId: cover })
  })

  it("keeps what a person did while it ran", async () => {
    const { noteSetId, ids, commit } = await openRun(4)
    const [voiced, cover, approved, ignored] = ids
    await updateAssignedInstrument(voiced, { name: "oboe", key: "C", voice: 1 })
    await updatePageCategory(cover, "cover")
    await setPageVerdict({ noteSetId, fileId: approved, verdict: "approved", by: "a@x.no" })
    await setPageVerdict({ noteSetId, fileId: ignored, verdict: "ignored", by: "a@x.no" })

    expect(await commit()).toBe("written")

    expect(await read(voiced)).toMatchObject({ assignedInstrument: { name: "oboe" }, assignedInstrumentSource: "manual" })
    expect(await read(cover)).toMatchObject({ pageCategory: "cover", pageCategorySource: "manual", assignedInstrument: null })
    expect(await read(approved)).toMatchObject({ assignedInstrument: FLUTE, pageApprovedBy: "a@x.no" })
    expect(await read(ignored)).toMatchObject({ ignoredSource: "manual" })
  })

  it("keeps the version a person took into use while it ran", async () => {
    const { ids, draft, commit } = await openRun()
    const [first, second] = ids
    await connectTestDb().update(files).set({ duplicateOfId: first }).where(eq(files.id, second))
    linkVersion(draft, second, first)
    await swapDuplicatePrimary(second, first)

    expect(await commit()).toBe("written")

    expect(await read(second)).toMatchObject({ duplicateOfId: null, assignedInstrument: FLUTE })
    expect(await read(first)).toMatchObject({ duplicateOfId: second })
  })

  it("stores nothing when the run was stopped or replaced", async () => {
    const db = connectTestDb()
    const stops: Array<[string, (run: Awaited<ReturnType<typeof openRun>>) => Promise<unknown>]> = [
      ["abort", ({ noteSetId }) => db.update(noteSets).set({ abortRequested: new Date() }).where(eq(noteSets.id, noteSetId))],
      ["gone", ({ runId }) => db.delete(stageRuns).where(eq(stageRuns.id, runId))],
      ["failed", ({ runId }) => db.update(stageRuns).set({ status: "failed" }).where(eq(stageRuns.id, runId))],
      ["move", ({ noteSetId, ids }) => movePages("test-org", noteSetId, [ids[1]], { kind: "new" })],
    ]
    for (const [name, stop] of stops) {
      const run = await openRun()
      await stop(run)
      expect([name, await run.commit()]).toEqual([name, "superseded"])
      expect(await read(run.ids[0])).toMatchObject({ assignedInstrument: TRUMPET })
      expect(await readSet(run.noteSetId)).toMatchObject({ title: "Before" })
    }
  })

  it("stores nothing when pages came or went", async () => {
    const { noteSetId, ids, commit } = await openRun()
    await seedFile({ noteSetId, status: "done", sortOrder: 9 })
    expect(await commit()).toBe("pages-changed")
    expect(await read(ids[0])).toMatchObject({ assignedInstrument: TRUMPET })
    expect(await readSet(noteSetId)).toMatchObject({ title: "Before", pipelineStatus: "analyzing" })
  })

  it("waits for a person's save that is under way, and keeps it", async () => {
    const { ids, commit } = await openRun()
    let stored: Promise<CommitOutcome> | undefined
    await connectTestDb().transaction(async (tx) => {
      await tx
        .update(files)
        .set({ assignedInstrument: { name: "oboe", key: "C", voice: 1 }, assignedInstrumentSource: "manual" })
        .where(eq(files.id, ids[1]))
      stored = commit()
      await new Promise((resolve) => setTimeout(resolve, 250))
      // Not stored yet: another reader still sees the last result.
      expect(await read(ids[0])).toMatchObject({ assignedInstrument: TRUMPET })
    })
    expect(await stored).toBe("written")
    expect(await read(ids[0])).toMatchObject({ assignedInstrument: FLUTE })
    expect(await read(ids[1])).toMatchObject({ assignedInstrument: { name: "oboe" } })
  })
})
