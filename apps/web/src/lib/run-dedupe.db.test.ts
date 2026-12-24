import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { and, eq } from "drizzle-orm"
import { files, stageRuns } from "../db/schema.js"
import type { SetDraft } from "./set-draft.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"

// Only the dedupe stage is under test here.
// Analyze is stubbed, but for the two steps of it these tests lean on: after
// voice dedupe, the last pass that pairs scans, a page left in use forgets
// its hand-over (lib/hand-over.ts), and then the draft is stored.
vi.mock("@/lib/run-analyze", () => ({
  runAnalyze: vi.fn(async (draft: SetDraft) => {
    const { forgetHandOvers } = await import("@/lib/hand-over")
    const { commitDraft } = await import("@/lib/commit-draft")
    forgetHandOvers(draft)
    const run = await connectTestDb().query.stageRuns.findFirst({
      where: and(eq(stageRuns.noteSetId, draft.noteSetId), eq(stageRuns.stage, "dedupe")),
    })
    return commitDraft(draft, run?.id ?? "", async () => {})
  }),
}))

const { runDedupe } = await import("./run-dedupe.js")
const { dropLastRun } = await import("./note-set-ready.js")
const { promoteVersion, setPageVerdict } = await import("./page-review.js")

const OCR = "Trumpet 2 in Bb, the same page scanned twice, with enough words to compare"
const TRUMPET = { name: "Trumpet", key: "Bb", voice: 2 }

describe.skipIf(!hasTestDb)("a re-run and a member's ignore", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  async function seedPage(noteSetId: string, cleanAnalysis: { isBlank: boolean } = { isBlank: false }) {
    const db = connectTestDb()
    const id = await seedFile({ noteSetId, status: "done", cleanAnalysis })
    await db.insert(stageRuns).values({
      id: `extract-${id}`,
      stage: "extract",
      fileId: id,
      noteSetId,
      status: "done",
      result: { ocrText: OCR, imageHash: "00ff00ff00ff00ff" },
    })
    return id
  }

  /** What "Kjør på nytt" does before the pipeline picks the set up again. */
  async function rerun(noteSetId: string) {
    await dropLastRun(noteSetId)
    await connectTestDb().insert(stageRuns).values({
      id: `dedupe-${noteSetId}-${Date.now()}`,
      stage: "dedupe",
      noteSetId,
      status: "pending",
    })
    await runDedupe(noteSetId, new AbortController().signal, "test-org")
  }

  const read = async (id: string) => {
    const [row] = await connectTestDb().select().from(files).where(eq(files.id, id))
    return row
  }

  const HOUR = 60 * 60 * 1000
  const MARKED_AT = new Date(Date.now() - 2 * HOUR)
  const before = (hours: number) => new Date(MARKED_AT.getTime() - hours * HOUR)
  const after = (hours: number) => new Date(MARKED_AT.getTime() + hours * HOUR)

  /** Two scans of one page, in id order, so each test can try both ways round. */
  async function seedTwoCopies() {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)].sort()
    return {
      noteSetId,
      bothWays: [
        [first, second],
        [second, first],
      ],
    }
  }

  /** Back to two plain copies, so the loop's second round starts clean. */
  const clear = (noteSetId: string) =>
    connectTestDb()
      .update(files)
      .set({
        duplicateOfId: null,
        pageCategory: null,
        pageCategorySource: null,
        assignedInstrument: null,
        assignedInstrumentSource: null,
        voiceUnassignedAt: null,
        rescanRequestedAt: null,
        pageApprovedAt: null,
        pageApprovedBy: null,
        scanCut: null,
      })
      .where(eq(files.noteSetId, noteSetId))

  const patch = (id: string, values: Partial<typeof files.$inferInsert>) =>
    connectTestDb().update(files).set(values).where(eq(files.id, id))

  /** Another scan of the page that the dedupe stage does not match: other words, another image. */
  async function seedUnlikeCopy(noteSetId: string) {
    const id = await seedFile({ noteSetId, status: "done", cleanAnalysis: { isBlank: false } })
    await connectTestDb()
      .insert(stageRuns)
      .values({
        id: `extract-${id}`,
        stage: "extract",
        fileId: id,
        noteSetId,
        status: "done",
        result: { ocrText: "Second trumpet, a crooked and pale scan that reads quite differently", imageHash: "ffff0000ffff0000" },
      })
    return id
  }

  it("keeps an ignored version ignored, whichever id sorts first", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)].sort()
    for (const [ignored, used] of [
      [first, second],
      [second, first],
    ]) {
      await connectTestDb().update(files).set({ ignoredAt: null, ignoredSource: null, duplicateOfId: null }).where(eq(files.noteSetId, noteSetId))
      await setPageVerdict({ noteSetId, fileId: ignored, verdict: "ignored", by: "a@x.no" })

      await rerun(noteSetId)

      expect(await read(ignored)).toMatchObject({ ignoredSource: "manual", duplicateOfId: used })
      expect((await read(ignored)).ignoredAt).not.toBeNull()
      expect(await read(used)).toMatchObject({ ignoredAt: null, duplicateOfId: null })
    }
  })

  it("keeps the version a member approved in use, whichever id sorts first", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)].sort()
    for (const [approved, other] of [
      [first, second],
      [second, first],
    ]) {
      await connectTestDb().update(files).set({ pageApprovedAt: null, pageApprovedBy: null }).where(eq(files.noteSetId, noteSetId))
      await connectTestDb().update(files).set({ pageApprovedAt: new Date(), pageApprovedBy: "a@x.no" }).where(eq(files.id, approved))

      await rerun(noteSetId)

      expect(await read(approved)).toMatchObject({ duplicateOfId: null, pageApprovedBy: "a@x.no" })
      expect(await read(other)).toMatchObject({ duplicateOfId: approved })
    }
  })

  it("keeps the version a member picked in use, whichever id sorts first", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)].sort()
    await rerun(noteSetId)
    for (const [picked, other] of [
      [second, first],
      [first, second],
    ]) {
      await connectTestDb().transaction((tx) => promoteVersion(tx, picked, other))

      await rerun(noteSetId)

      expect(await read(picked)).toMatchObject({ duplicateOfId: null })
      expect((await read(picked)).versionPickedAt).not.toBeNull()
      expect(await read(other)).toMatchObject({ duplicateOfId: picked, versionPickedAt: null })
    }
  })

  it("takes the approval off the copy that becomes an older version", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)]
    await connectTestDb()
      .update(files)
      .set({ pageApprovedAt: new Date(), pageApprovedBy: "a@x.no" })
      .where(eq(files.noteSetId, noteSetId))

    await rerun(noteSetId)

    const rows = [await read(first), await read(second)]
    const used = rows.find((r) => r.duplicateOfId === null)
    const older = rows.find((r) => r.duplicateOfId !== null)
    expect(used?.pageApprovedBy).toBe("a@x.no")
    expect(older).toMatchObject({ duplicateOfId: used?.id, pageApprovedAt: null, pageApprovedBy: null })
  })

  it("uses the copy the scanner did not cut, whichever id sorts first", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)].sort()
    for (const [cutPage, whole] of [
      [first, second],
      [second, first],
    ]) {
      await connectTestDb().update(files).set({ scanCut: null }).where(eq(files.noteSetId, noteSetId))
      await connectTestDb().update(files).set({ scanCut: { edge: "bottom", gap: 0.004 } }).where(eq(files.id, cutPage))

      await rerun(noteSetId)

      expect(await read(cutPage)).toMatchObject({ duplicateOfId: whole })
      expect(await read(whole)).toMatchObject({ duplicateOfId: null })
    }
  })

  it("moves a voice set by hand on a cut page to the whole copy that replaces it", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const cutPage = await seedPage(noteSetId)
    const whole = await seedPage(noteSetId)
    await connectTestDb()
      .update(files)
      .set({ scanCut: { edge: "bottom", gap: 0.004 }, assignedInstrument: TRUMPET, assignedInstrumentSource: "manual", sortOrder: 3 })
      .where(eq(files.id, cutPage))
    await connectTestDb().update(files).set({ sortOrder: 9 }).where(eq(files.id, whole))

    await rerun(noteSetId)

    expect(await read(whole)).toMatchObject({
      duplicateOfId: null,
      assignedInstrument: TRUMPET,
      assignedInstrumentSource: "manual",
      sortOrder: 3,
    })
  })

  it("uses the copy with no pencil marks, whichever id sorts first", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)].sort()
    for (const [marked, clean] of [
      [first, second],
      [second, first],
    ]) {
      await patch(marked, { pencilMarks: 661 })
      await patch(clean, { pencilMarks: 0 })

      await rerun(noteSetId)

      expect(await read(marked)).toMatchObject({ duplicateOfId: clean })
      expect(await read(clean)).toMatchObject({ duplicateOfId: null })
    }
  })

  it("moves a voice set by hand on a written-on page to the clean copy that replaces it", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const marked = await seedPage(noteSetId)
    const clean = await seedPage(noteSetId)
    await patch(marked, { pencilMarks: 2049, assignedInstrument: TRUMPET, assignedInstrumentSource: "manual", sortOrder: 3 })
    await patch(clean, { pencilMarks: 0, sortOrder: 9 })

    await rerun(noteSetId)

    expect(await read(clean)).toMatchObject({
      duplicateOfId: null,
      assignedInstrument: TRUMPET,
      assignedInstrumentSource: "manual",
      sortOrder: 3,
    })
  })

  it("keeps a whole copy with pencil over a clean one the scanner cut, and a member's pick over both", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const marked = await seedPage(noteSetId)
    const clean = await seedPage(noteSetId)
    await patch(marked, { pencilMarks: 2049 })
    await patch(clean, { pencilMarks: 0, scanCut: { edge: "bottom", gap: 0.004 } })
    await rerun(noteSetId)
    expect(await read(clean)).toMatchObject({ duplicateOfId: marked })

    await patch(clean, { scanCut: null, duplicateOfId: null })
    await patch(marked, { pageApprovedAt: new Date() })
    await rerun(noteSetId)
    expect(await read(clean)).toMatchObject({ duplicateOfId: marked })
  })

  it("keeps the voice of an ignored page, so it stays at its place", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const page = await seedPage(noteSetId)
    const other = await seedPage(noteSetId)
    await connectTestDb()
      .update(files)
      .set({ assignedInstrument: TRUMPET, assignedInstrumentSource: "auto" })
      .where(eq(files.noteSetId, noteSetId))
    await setPageVerdict({ noteSetId, fileId: page, verdict: "ignored", by: null })

    await rerun(noteSetId)

    expect((await read(page)).assignedInstrument).toEqual(TRUMPET)
    expect((await read(other)).assignedInstrument).toBeNull()
  })

  it("ignores a blank page by itself, and looks again when it stops being blank", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const blank = await seedPage(noteSetId, { isBlank: true })

    await rerun(noteSetId)
    expect(await read(blank)).toMatchObject({ ignoredSource: "auto" })
    expect((await read(blank)).ignoredAt).not.toBeNull()

    await connectTestDb().update(files).set({ cleanAnalysis: { isBlank: false } }).where(eq(files.id, blank))
    await rerun(noteSetId)
    expect(await read(blank)).toMatchObject({ ignoredAt: null, ignoredSource: null })
  })

  it("leaves a blank page included when a member included it", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const blank = await seedPage(noteSetId, { isBlank: true })
    await rerun(noteSetId)
    await setPageVerdict({ noteSetId, fileId: blank, verdict: null, by: "a@x.no" })

    await rerun(noteSetId)

    expect(await read(blank)).toMatchObject({ ignoredAt: null, ignoredSource: "manual" })
  })

  // lib/later-scan.ts: only a scan made after the unassign replaces the
  // page. Duplicate links are cleared before a re-run, so time is all there is.
  describe("pages with no header text", () => {
    /**
     * A part page as extract stores it when the spatial filter left no header
     * text: the label is only in the unfiltered lines. Until 2026-11-12 such
     * a page sat the stage out (set rgvFSS4Ao0BPPYCjjuIaz).
     */
    async function seedTextless(noteSetId: string, label: string, imageHash = "00ff00ff00ff00ff") {
      const id = await seedFile({ noteSetId, status: "done", cleanAnalysis: { isBlank: false } })
      await connectTestDb()
        .insert(stageRuns)
        .values({
          id: `extract-${id}`,
          stage: "extract",
          fileId: id,
          noteSetId,
          status: "done",
          result: {
            ocrText: "",
            imageHash,
            rawLines: [
              { text: "Theme From SPIDER-MAN", height: 120, centerY: 200 },
              { text: label, height: 60, centerY: 410 },
            ],
          },
        })
      return id
    }

    async function seedTwoTextless(label: string) {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const [first, second] = [await seedTextless(noteSetId, label), await seedTextless(noteSetId, label)].sort()
      return {
        noteSetId,
        bothWays: [
          [first, second],
          [second, first],
        ],
      }
    }

    it("pairs two scans of a page whose label was cut off, by their image, and keeps the earlier one in use", async () => {
      const { noteSetId, bothWays } = await seedTwoTextless("E")
      for (const [earlier, later] of bothWays) {
        await clear(noteSetId)
        await patch(earlier, { sortOrder: 1 })
        await patch(later, { sortOrder: 7201 })

        await rerun(noteSetId)

        expect(await read(earlier)).toMatchObject({ duplicateOfId: null })
        expect(await read(later)).toMatchObject({ duplicateOfId: earlier })
      }
    })

    it("leaves two pages apart when their images differ", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const a = await seedTextless(noteSetId, "E")
      // Three bits off: within the distance pages with text get, not here.
      const b = await seedTextless(noteSetId, "E", "00ff00ff00ff00f8")

      await rerun(noteSetId)

      expect(await read(a)).toMatchObject({ duplicateOfId: null })
      expect(await read(b)).toMatchObject({ duplicateOfId: null })
    })

    it("replaces a page taken off its voice by a later scan of it, whichever id sorts first", async () => {
      const { noteSetId, bothWays } = await seedTwoTextless("OBOE")
      for (const [offVoice, newScan] of bothWays) {
        await clear(noteSetId)
        // A row from before the stamp: it counts from the page's own upload.
        await patch(offVoice, {
          pageCategory: null,
          pageCategorySource: "manual",
          voiceUnassignedAt: null,
          createdAt: before(1),
        })
        await patch(newScan, { createdAt: after(1) })

        await rerun(noteSetId)

        expect(await read(newScan)).toMatchObject({ duplicateOfId: null, pageCategorySource: null })
        expect(await read(offVoice)).toMatchObject({ duplicateOfId: newScan, pageCategorySource: "manual" })
      }
    })

    it("moves a voice set by hand to a copy that reads its label and so takes the page's place", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      // The same image: one scan lost its label, a person placed that one.
      const placed = await seedTextless(noteSetId, "E")
      const reads = await seedTextless(noteSetId, "OBOE")
      const FLUTE = { name: "flute", key: "", voice: 2 }
      await patch(placed, {
        pageCategory: "instrument",
        pageCategorySource: "manual",
        assignedInstrument: FLUTE,
        assignedInstrumentSource: "manual",
        sortOrder: 4,
      })

      await rerun(noteSetId)

      expect(await read(placed)).toMatchObject({ duplicateOfId: reads })
      expect(await read(reads)).toMatchObject({
        duplicateOfId: null,
        sortOrder: 4,
        pageCategory: "instrument",
        pageCategorySource: "manual",
        assignedInstrument: FLUTE,
        assignedInstrumentSource: "manual",
      })
    })

    it("keeps the copy a person gave a voice in use, whichever id sorts first", async () => {
      const { noteSetId, bothWays } = await seedTwoTextless("E")
      const OBOE = { name: "oboe", key: "", voice: 1 }
      for (const [placed, other] of bothWays) {
        await clear(noteSetId)
        await patch(placed, {
          pageCategory: "instrument",
          pageCategorySource: "manual",
          assignedInstrument: OBOE,
          assignedInstrumentSource: "manual",
        })

        await rerun(noteSetId)

        expect(await read(placed)).toMatchObject({
          duplicateOfId: null,
          assignedInstrument: OBOE,
          assignedInstrumentSource: "manual",
        })
        expect(await read(other)).toMatchObject({ duplicateOfId: placed })
      }
    })
  })

  describe("a page a person took off its voice", () => {
    /** The row as `unassignVoicePage` leaves it. `at` null is a row from before the stamp. */
    const takeOffVoice = (id: string, at: Date | null, uploadedAt: Date) =>
      patch(id, {
        pageCategory: null,
        pageCategorySource: "manual",
        assignedInstrument: null,
        assignedInstrumentSource: null,
        voiceUnassignedAt: at,
        createdAt: uploadedAt,
      })

    it("uses a scan made afterwards and puts it where the old page was, whichever id sorts first", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [offVoice, newScan] of bothWays) {
        await clear(noteSetId)
        await takeOffVoice(offVoice, MARKED_AT, before(1))
        await patch(offVoice, { sortOrder: 3 })
        await patch(newScan, { createdAt: after(1), sortOrder: 9 })

        await rerun(noteSetId)

        // In use, at the old page's place, and free for analysis to give it
        // a voice: the empty category of the old page did not come along.
        expect(await read(newScan)).toMatchObject({
          duplicateOfId: null,
          sortOrder: 3,
          pageCategory: null,
          pageCategorySource: null,
        })
        expect(await read(offVoice)).toMatchObject({
          duplicateOfId: newScan,
          pageCategory: null,
          pageCategorySource: "manual",
          assignedInstrument: null,
        })
      }
    })

    it("stays in use over a copy that was there already, whichever id sorts first", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [offVoice, older] of bothWays) {
        await clear(noteSetId)
        await takeOffVoice(offVoice, MARKED_AT, before(3))
        // Uploaded after the off-voice page, but before the person spoke.
        await patch(older, { createdAt: before(1) })

        await rerun(noteSetId)

        expect(await read(offVoice)).toMatchObject({ duplicateOfId: null, pageCategorySource: "manual" })
        expect(await read(older)).toMatchObject({ duplicateOfId: offVoice })
      }
    })

    it("stays in use over an older copy a member approved", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [offVoice, older] of bothWays) {
        await clear(noteSetId)
        await takeOffVoice(offVoice, MARKED_AT, before(3))
        await patch(older, { createdAt: before(4), pageApprovedAt: before(2), pageApprovedBy: "a@x.no" })

        await rerun(noteSetId)

        expect(await read(offVoice)).toMatchObject({ duplicateOfId: null })
        expect(await read(older)).toMatchObject({ duplicateOfId: offVoice, pageApprovedAt: null, pageApprovedBy: null })
      }
    })

    it("counts a row from before the stamp from the page's own upload", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [offVoice, other] of bothWays) {
        // A scan that came after the page wins, as the two production pages need.
        await clear(noteSetId)
        await takeOffVoice(offVoice, null, before(2))
        await patch(other, { createdAt: before(1) })
        await rerun(noteSetId)
        expect(await read(other)).toMatchObject({ duplicateOfId: null, pageCategorySource: null })
        expect(await read(offVoice)).toMatchObject({ duplicateOfId: other })

        // A copy from before the page does not.
        await clear(noteSetId)
        await takeOffVoice(offVoice, null, before(2))
        await patch(other, { createdAt: before(3) })
        await rerun(noteSetId)
        expect(await read(offVoice)).toMatchObject({ duplicateOfId: null })
        expect(await read(other)).toMatchObject({ duplicateOfId: offVoice })
      }
    })

    it("does not hand its empty category to the new scan when it was also marked for rescan", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [offVoice, newScan] of bothWays) {
        await clear(noteSetId)
        await takeOffVoice(offVoice, MARKED_AT, before(1))
        await patch(offVoice, { rescanRequestedAt: MARKED_AT, sortOrder: 3 })
        await patch(newScan, { createdAt: after(1), sortOrder: 9 })

        await rerun(noteSetId)

        expect(await read(newScan)).toMatchObject({ duplicateOfId: null, sortOrder: 3, pageCategorySource: null })
        expect(await read(offVoice)).toMatchObject({ duplicateOfId: newScan })
      }
    })

    it("takes no voice or place from an older copy the scanner cut", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [offVoice, olderCut] of bothWays) {
        await clear(noteSetId)
        await takeOffVoice(offVoice, MARKED_AT, before(3))
        await patch(offVoice, { sortOrder: 3 })
        // The cut copy once stood for the page, with a voice set by hand.
        await patch(olderCut, {
          createdAt: before(4),
          sortOrder: 9,
          scanCut: { edge: "bottom", gap: 0.004 },
          assignedInstrument: TRUMPET,
          assignedInstrumentSource: "manual",
          pageCategory: "instrument",
          pageCategorySource: "manual",
        })

        await rerun(noteSetId)

        expect(await read(offVoice)).toMatchObject({
          duplicateOfId: null,
          sortOrder: 3,
          pageCategory: null,
          pageCategorySource: "manual",
          assignedInstrument: null,
          assignedInstrumentSource: null,
        })
        expect(await read(olderCut)).toMatchObject({ duplicateOfId: offVoice })
      }
    })

    it("keeps a copy that was already its version, also one the stage cannot match again", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const offVoice = await seedPage(noteSetId)
      // Voice dedupe once made this one a version of the page.
      const older = await seedUnlikeCopy(noteSetId)
      await takeOffVoice(offVoice, MARKED_AT, before(3))
      await patch(older, { createdAt: before(4), duplicateOfId: offVoice })

      await rerun(noteSetId)
      await rerun(noteSetId)

      expect(await read(offVoice)).toMatchObject({ duplicateOfId: null, pageCategorySource: "manual" })
      expect(await read(older)).toMatchObject({ duplicateOfId: offVoice })
    })

    it("works the link out again for a copy that came after the unassign", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const offVoice = await seedPage(noteSetId)
      const newScan = await seedPage(noteSetId)
      const unlike = await seedUnlikeCopy(noteSetId)
      // As in production: both newer scans sit hidden behind the off-voice
      // page, which has no stamp yet.
      await takeOffVoice(offVoice, null, before(2))
      await patch(newScan, { createdAt: before(1), duplicateOfId: offVoice })
      await patch(unlike, { createdAt: before(1), duplicateOfId: offVoice })

      await rerun(noteSetId)

      expect(await read(newScan)).toMatchObject({ duplicateOfId: null })
      expect(await read(offVoice)).toMatchObject({ duplicateOfId: newScan })
      // No longer hidden: analysis reads it as a page of its own.
      expect(await read(unlike)).toMatchObject({ duplicateOfId: null })
    })

    it("moves the versions it kept along to the scan that replaces it", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const offVoice = await seedPage(noteSetId)
      const older = await seedUnlikeCopy(noteSetId)
      const newScan = await seedPage(noteSetId)
      await takeOffVoice(offVoice, MARKED_AT, before(3))
      await patch(older, { createdAt: before(4), duplicateOfId: offVoice })
      await patch(newScan, { createdAt: after(1) })

      await rerun(noteSetId)

      expect(await read(newScan)).toMatchObject({ duplicateOfId: null })
      expect(await read(offVoice)).toMatchObject({ duplicateOfId: newScan })
      expect(await read(older)).toMatchObject({ duplicateOfId: newScan })
    })
  })

  // lib/later-scan.ts: the same rule for "Trenger ny skann". The mark is on
  // the page, so only a scan made after it takes the page's place.
  describe("a page a member marked for a new scan", () => {
    const flag = (id: string, uploadedAt: Date) =>
      patch(id, { rescanRequestedAt: MARKED_AT, rescanRequestedBy: "a@x.no", createdAt: uploadedAt })

    it("stays in use over its older version on a re-run with no new scan, whichever id sorts first", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [flagged, older] of bothWays) {
        await clear(noteSetId)
        await flag(flagged, before(1))
        await patch(flagged, { sortOrder: 3 })
        await patch(older, { createdAt: before(2), duplicateOfId: flagged, sortOrder: 9 })

        await rerun(noteSetId)
        await rerun(noteSetId)

        const page = await read(flagged)
        expect(page).toMatchObject({ duplicateOfId: null, sortOrder: 3 })
        expect(page.rescanRequestedAt).toEqual(MARKED_AT)
        expect(await read(older)).toMatchObject({ duplicateOfId: flagged, sortOrder: 9 })
      }
    })

    it("stays in use over a copy that was there already but had no link, whichever id sorts first", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [flagged, older] of bothWays) {
        await clear(noteSetId)
        await flag(flagged, before(3))
        // Uploaded after the flagged page, but before the member marked it.
        await patch(older, { createdAt: before(1) })

        await rerun(noteSetId)

        expect(await read(flagged)).toMatchObject({ duplicateOfId: null })
        expect(await read(older)).toMatchObject({ duplicateOfId: flagged })
      }
    })

    it("stays in use over an older copy a member approved", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [flagged, older] of bothWays) {
        await clear(noteSetId)
        await flag(flagged, before(3))
        await patch(older, { createdAt: before(4), pageApprovedAt: before(2), pageApprovedBy: "a@x.no" })

        await rerun(noteSetId)

        expect(await read(flagged)).toMatchObject({ duplicateOfId: null })
        expect(await read(older)).toMatchObject({ duplicateOfId: flagged, pageApprovedAt: null, pageApprovedBy: null })
      }
    })

    it("takes no voice or place from an older copy the scanner cut", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [flagged, olderCut] of bothWays) {
        await clear(noteSetId)
        await flag(flagged, before(3))
        await patch(flagged, { sortOrder: 3 })
        await patch(olderCut, {
          createdAt: before(4),
          sortOrder: 9,
          scanCut: { edge: "bottom", gap: 0.004 },
          assignedInstrument: TRUMPET,
          assignedInstrumentSource: "manual",
        })

        await rerun(noteSetId)

        expect(await read(flagged)).toMatchObject({ duplicateOfId: null, sortOrder: 3, assignedInstrument: null })
        expect(await read(olderCut)).toMatchObject({ duplicateOfId: flagged })
      }
    })

    it("keeps an older version the dedupe stage cannot match again", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const flagged = await seedPage(noteSetId)
      // Voice dedupe once made this one a version of the page.
      const older = await seedUnlikeCopy(noteSetId)
      await flag(flagged, before(3))
      await patch(older, { createdAt: before(4), duplicateOfId: flagged })

      await rerun(noteSetId)
      await rerun(noteSetId)

      expect(await read(flagged)).toMatchObject({ duplicateOfId: null })
      expect(await read(older)).toMatchObject({ duplicateOfId: flagged })
    })

    it("does not come back in use, or marked, after a member took an older version into use", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const flagged = await seedPage(noteSetId)
      const older = await seedUnlikeCopy(noteSetId)
      await flag(flagged, before(3))
      await patch(older, { createdAt: before(4), duplicateOfId: flagged })
      // "Foretrekk denne" on the older version.
      await connectTestDb().transaction((tx) => promoteVersion(tx, older, flagged))

      await rerun(noteSetId)

      // Two plain pages now: the stage does not match them, and no mark
      // puts one behind the other. Voice dedupe decides, as for any page.
      expect(await read(flagged)).toMatchObject({ duplicateOfId: null, rescanRequestedAt: null })
      expect(await read(older)).toMatchObject({ duplicateOfId: null })
    })

    it("hands its place and what a person set on it to a scan made afterwards, whichever id sorts first", async () => {
      const { noteSetId, bothWays } = await seedTwoCopies()
      for (const [flagged, newScan] of bothWays) {
        await clear(noteSetId)
        await flag(flagged, before(1))
        await patch(flagged, {
          sortOrder: 3,
          assignedInstrument: TRUMPET,
          assignedInstrumentSource: "manual",
          pageCategory: "instrument",
          pageCategorySource: "manual",
        })
        await patch(newScan, { createdAt: after(1), sortOrder: 9 })

        await rerun(noteSetId)

        expect(await read(newScan)).toMatchObject({
          duplicateOfId: null,
          sortOrder: 3,
          assignedInstrument: TRUMPET,
          assignedInstrumentSource: "manual",
          pageCategory: "instrument",
          pageCategorySource: "manual",
          rescanRequestedAt: null,
        })
        // A duplicate never counts as flagged, so the rescan is settled.
        expect(await read(flagged)).toMatchObject({ duplicateOfId: newScan })
      }
    })

    it("uses a scan made afterwards that an earlier run hid behind the flagged page", async () => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const flagged = await seedPage(noteSetId)
      const older = await seedUnlikeCopy(noteSetId)
      const newScan = await seedPage(noteSetId)
      await flag(flagged, before(3))
      await patch(older, { createdAt: before(4), duplicateOfId: flagged })
      await patch(newScan, { createdAt: after(1), duplicateOfId: flagged })

      await rerun(noteSetId)

      expect(await read(newScan)).toMatchObject({ duplicateOfId: null })
      expect(await read(flagged)).toMatchObject({ duplicateOfId: newScan })
      // The version the flagged page kept moves along.
      expect(await read(older)).toMatchObject({ duplicateOfId: newScan })
    })
  })

  // The reset before a re-run clears the duplicate links, so dedupe finds the
  // same pair again. The old page hands over once (files.handed_over_to_id):
  // what a person set on the new scan afterwards is theirs.
  describe("a page that already handed its place to a new scan", () => {
    const HOUR = 60 * 60 * 1000
    const MARKED_AT = new Date(Date.now() - 5 * HOUR)
    const TRUMPET_3 = { name: "Trumpet", key: "Bb", voice: 3 }

    const patch = (id: string, values: Partial<typeof files.$inferInsert>) =>
      connectTestDb().update(files).set(values).where(eq(files.id, id))

    const lostBy = {
      "the scanner cut": { scanCut: { edge: "bottom", gap: 0.004 } },
      "a member marked for a new scan": { rescanRequestedAt: MARKED_AT, rescanRequestedBy: "a@x.no" },
    } satisfies Record<string, Partial<typeof files.$inferInsert>>
    const kinds = Object.keys(lostBy) as (keyof typeof lostBy)[]

    /** An old page with a place and a voice set by hand, and a new scan of it, made later. */
    async function seedReplaced(kind: keyof typeof lostBy, ids?: { old: string; newScan: string; noteSetId: string }) {
      const noteSetId = ids?.noteSetId ?? (await seedNoteSet({ pipelineStatus: "done" }))
      const [old, newScan] = ids ? [ids.old, ids.newScan] : [await seedPage(noteSetId), await seedPage(noteSetId)]
      await patch(old, {
        ...lostBy[kind],
        createdAt: new Date(MARKED_AT.getTime() - HOUR),
        assignedInstrument: TRUMPET,
        assignedInstrumentSource: "manual",
        pageCategory: "instrument",
        pageCategorySource: "manual",
        sortOrder: 3,
      })
      await patch(newScan, { createdAt: new Date(MARKED_AT.getTime() + HOUR), sortOrder: 9 })
      return { noteSetId, old, newScan }
    }

    it.each(kinds)("keeps the voice and place a person then set on the new scan: a page %s", async (kind) => {
      const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
      const [first, second] = [await seedPage(noteSetId), await seedPage(noteSetId)].sort()
      // Whichever id sorts first.
      for (const [old, newScan] of [
        [first, second],
        [second, first],
      ]) {
        // Back to two plain copies, so the second round starts clean.
        await connectTestDb()
          .update(files)
          .set({
            duplicateOfId: null,
            handedOverToId: null,
            scanCut: null,
            rescanRequestedAt: null,
            rescanRequestedBy: null,
            assignedInstrument: null,
            assignedInstrumentSource: null,
            pageCategory: null,
            pageCategorySource: null,
          })
          .where(eq(files.noteSetId, noteSetId))
        await seedReplaced(kind, { noteSetId, old, newScan })

        await rerun(noteSetId)
        // The first hand-over still happens.
        expect(await read(newScan)).toMatchObject({
          duplicateOfId: null,
          assignedInstrument: TRUMPET,
          assignedInstrumentSource: "manual",
          pageCategory: "instrument",
          pageCategorySource: "manual",
          sortOrder: 3,
        })
        expect(await read(old)).toMatchObject({ duplicateOfId: newScan })

        // A person moves the new scan to another voice, another place and another category.
        await patch(newScan, { assignedInstrument: TRUMPET_3, sortOrder: 5, pageCategory: "overview" })
        await rerun(noteSetId)
        await rerun(noteSetId)

        expect(await read(newScan)).toMatchObject({
          duplicateOfId: null,
          assignedInstrument: TRUMPET_3,
          assignedInstrumentSource: "manual",
          pageCategory: "overview",
          pageCategorySource: "manual",
          sortOrder: 5,
        })
        expect(await read(old)).toMatchObject({ duplicateOfId: newScan })
      }
    })

    it.each(kinds)("does not bring back a voice a person took away again: a page %s", async (kind) => {
      const { noteSetId, old, newScan } = await seedReplaced(kind)
      await rerun(noteSetId)

      // "Tilbakestill": the voice and the category are for analysis to find again.
      await patch(newScan, {
        assignedInstrument: null,
        assignedInstrumentSource: null,
        pageCategory: null,
        pageCategorySource: null,
      })
      await rerun(noteSetId)

      expect(await read(newScan)).toMatchObject({
        duplicateOfId: null,
        assignedInstrument: null,
        assignedInstrumentSource: null,
        pageCategorySource: null,
      })
      expect(await read(old)).toMatchObject({ duplicateOfId: newScan, assignedInstrument: TRUMPET })
    })

    it("hands over again after a person put the old page back in use", async () => {
      const { noteSetId, old, newScan } = await seedReplaced("a member marked for a new scan")
      await rerun(noteSetId)

      // "Foretrekk denne" on the old page, then a new voice and place for it.
      await connectTestDb().transaction((tx) => promoteVersion(tx, old, newScan))
      await patch(old, { assignedInstrument: TRUMPET_3, sortOrder: 5 })
      await rerun(noteSetId)

      // The new scan replaces the marked page again, with what the page now has.
      expect(await read(newScan)).toMatchObject({
        duplicateOfId: null,
        assignedInstrument: TRUMPET_3,
        assignedInstrumentSource: "manual",
        sortOrder: 5,
      })
      expect(await read(old)).toMatchObject({ duplicateOfId: newScan })
    })

    it("hands over again after a re-run put the old page back in use", async () => {
      const { noteSetId, old, newScan } = await seedReplaced("the scanner cut")
      await rerun(noteSetId)

      // A member approves the cut page, so the next run uses it again.
      await patch(old, { pageApprovedAt: new Date(), pageApprovedBy: "a@x.no" })
      await rerun(noteSetId)
      expect(await read(old)).toMatchObject({ duplicateOfId: null, handedOverToId: null })

      // It gets a new voice and place, loses the approval, and the whole scan wins again.
      await patch(old, { assignedInstrument: TRUMPET_3, sortOrder: 5, pageApprovedAt: null, pageApprovedBy: null })
      await rerun(noteSetId)

      expect(await read(newScan)).toMatchObject({
        duplicateOfId: null,
        assignedInstrument: TRUMPET_3,
        assignedInstrumentSource: "manual",
        sortOrder: 5,
      })
      expect(await read(old)).toMatchObject({ duplicateOfId: newScan })
    })

    it("keeps what a person set on the new scan when the old page was unlinked in between", async () => {
      const { noteSetId, old, newScan } = await seedReplaced("a member marked for a new scan")
      await rerun(noteSetId)

      await patch(newScan, { assignedInstrument: TRUMPET_3, sortOrder: 5 })
      // "Ikke duplikat" on the old page. The next run finds the pair again.
      await patch(old, { duplicateOfId: null })
      await rerun(noteSetId)

      expect(await read(newScan)).toMatchObject({ duplicateOfId: null, assignedInstrument: TRUMPET_3, sortOrder: 5 })
      expect(await read(old)).toMatchObject({ duplicateOfId: newScan })
    })

    it("takes nothing from a page two scans back", async () => {
      const { noteSetId, old, newScan } = await seedReplaced("a member marked for a new scan")
      await rerun(noteSetId)

      // The new scan gets a voice by hand, is marked too, and a third scan comes.
      const markedAgainAt = new Date(MARKED_AT.getTime() + 2 * HOUR)
      await patch(newScan, {
        assignedInstrument: TRUMPET_3,
        sortOrder: 5,
        rescanRequestedAt: markedAgainAt,
        rescanRequestedBy: "a@x.no",
      })
      const third = await seedPage(noteSetId)
      await patch(third, { createdAt: new Date(markedAgainAt.getTime() + HOUR), sortOrder: 9 })
      await rerun(noteSetId)
      await rerun(noteSetId)

      expect(await read(third)).toMatchObject({
        duplicateOfId: null,
        assignedInstrument: TRUMPET_3,
        assignedInstrumentSource: "manual",
        sortOrder: 5,
      })
      expect(await read(newScan)).toMatchObject({ duplicateOfId: third })
      expect(await read(old)).toMatchObject({ duplicateOfId: third })
    })
  })
})
