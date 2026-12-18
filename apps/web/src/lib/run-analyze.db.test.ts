import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { and, asc, eq, isNull } from "drizzle-orm"
import { files, noteSets, stageRuns, voiceNameCorrections } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"
import { writeVoiceDuplicates } from "./run-analyze.js"

// The second suite runs the server actions a person's clicks call. Only the
// session and Next's request helpers are stubbed.
vi.mock("@/lib/auth", () => ({
  getOrgId: vi.fn(async () => "test-org"),
  getOrganizationName: vi.fn(async () => "Org"),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({})) }))

const { runDedupe } = await import("@/lib/run-dedupe")
const { resetNoteSetAnalysis } = await import("@/lib/note-set-ready")
const {
  updateNoteSetMetadata,
  createVoice,
  markRescan,
  removeVoice,
  reorderVoicePages,
  swapDuplicatePrimary,
  unassignVoicePage,
  updateAssignedInstrument,
  updateCoverFile,
} = await import("@/app/notesett/[id]/actions")
const { loadVoiceValidation } = await import("@/lib/voice-summary")

describe.skipIf(!hasTestDb)("writeVoiceDuplicates", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  const pair = (fileId: string, duplicateOfId: string) => ({
    fileId,
    duplicateOfId,
    slot: "trumpet|1",
    textSimilarity: 1,
    imageDistance: 0,
    fullTextSimilarity: 0,
  })

  async function links(noteSetId: string) {
    const rows = await connectTestDb().query.files.findMany({ where: eq(files.noteSetId, noteSetId) })
    return new Map(rows.map((r) => [r.id, r.duplicateOfId]))
  }

  it("moves a demoted page's own duplicates along, so no chain forms", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const primary = await seedFile({ noteSetId, status: "done" })
    const demoted = await seedFile({ noteSetId, status: "done" })
    const older = await seedFile({ noteSetId, status: "done" })
    const other = await seedFile({ noteSetId, status: "done" })
    // The dedupe stage ran first and made `older` a duplicate of `demoted`.
    await db.update(files).set({ duplicateOfId: demoted }).where(eq(files.id, older))

    await writeVoiceDuplicates(noteSetId, [pair(demoted, primary)])

    const byId = await links(noteSetId)
    expect(byId.get(demoted)).toBe(primary)
    expect(byId.get(older)).toBe(primary)
    expect(byId.get(primary)).toBeNull()
    expect(byId.get(other)).toBeNull()
  })

  it("takes the approval off a page that becomes an older version", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const primary = await seedFile({ noteSetId, status: "done" })
    const demoted = await seedFile({ noteSetId, status: "done" })
    const stamp = { pageApprovedAt: new Date(), pageApprovedBy: "a@x.no" }
    await db.update(files).set(stamp).where(eq(files.noteSetId, noteSetId))

    await writeVoiceDuplicates(noteSetId, [pair(demoted, primary)])

    const rows = await db.query.files.findMany({ where: eq(files.noteSetId, noteSetId) })
    const by = new Map(rows.map((r) => [r.id, r.pageApprovedBy]))
    expect([by.get(demoted), by.get(primary)]).toEqual([null, "a@x.no"])
  })

  it("follows a page that is demoted in the same pass", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const a = await seedFile({ noteSetId, status: "done" })
    const b = await seedFile({ noteSetId, status: "done" })
    const c = await seedFile({ noteSetId, status: "done" })

    await writeVoiceDuplicates(noteSetId, [pair(c, b), pair(b, a)])

    const byId = await links(noteSetId)
    expect(byId.get(b)).toBe(a)
    expect(byId.get(c)).toBe(a)
  })
})

// Phase 2 for real (dedupe, analyze, store) on seeded OCR. No model is called:
// without an API key analysis works from its heuristics alone.
describe.skipIf(!hasTestDb)("a category a person set, through a real re-run", () => {
  beforeAll(() => {
    connectTestDb()
    vi.stubEnv("ANTHROPIC_API_KEY", "")
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  const HOUR = 60 * 60 * 1000
  const EARLIER = new Date(Date.now() - 3 * HOUR)

  // dHashes far apart, so only copies of one page ever look alike.
  const FLUTE_HASH = "ff00ff00ff00ff00"
  const OBOE_HASH = "00ff00ff00ff00ff"
  const TRUMPET_HASH = "0ff00ff00ff00ff0"
  const OVERVIEW_HASH = "f0f0f0f0f0f0f0f0"
  // 12 bits from OBOE_HASH: too far for the dedupe stage (5 bits), near
  // enough for voice dedupe (15 bits).
  const OBOE_RESCAN_HASH = "00ff00ff00f00000"

  const part = (label: string, own: string) => [label, "Locomotive Chase", "Allegro con brio", own]
  const FLUTE = part("Flute", "mf cresc. poco a poco")
  const OBOE = part("Oboe", "mp dolce espressivo")
  const TRUMPET = part("Bb Trumpet", "f marcato sempre")
  const OVERVIEW = ["INSTRUMENTATION", "1 - Conductor Score", "3 - Flute", "2 - Oboe", "4 - Bb Trumpet"]

  /** A page that finished Phase 1, with the OCR its extract stage would have stored. */
  async function seedPage(
    noteSetId: string,
    lines: string[],
    imageHash: string,
    opts: { sortOrder?: number; uploadedAt?: Date } = {},
  ) {
    const db = connectTestDb()
    const id = await seedFile({
      noteSetId,
      status: "done",
      cleanAnalysis: { isBlank: false },
      sortOrder: opts.sortOrder ?? 0,
    })
    await db
      .update(files)
      .set({ createdAt: opts.uploadedAt ?? EARLIER })
      .where(eq(files.id, id))
    const ocr = lines.map((text, i) => ({ text, centerY: 40 + i * 50, height: 12 }))
    await db.insert(stageRuns).values({
      id: `extract-${id}`,
      stage: "extract",
      fileId: id,
      noteSetId,
      status: "done",
      // rawLines and ocrUpscaled keep analysis from running OCR again.
      result: { ocrText: lines.join("\n"), lines: ocr, rawLines: ocr, pageHeight: 1000, imageHash, ocrUpscaled: true },
    })
    return id
  }

  /** "Kjør på nytt → Analyse": reset, then dedupe, analyze and store for real. */
  async function rerun(noteSetId: string) {
    await resetNoteSetAnalysis(noteSetId)
    await connectTestDb()
      .insert(stageRuns)
      .values([
        { id: `dedupe-${noteSetId}`, stage: "dedupe", noteSetId, status: "pending" },
        { id: `analyze-${noteSetId}`, stage: "analyze", noteSetId, status: "blocked" },
        { id: `store-${noteSetId}`, stage: "store", noteSetId, status: "blocked" },
      ])
    await runDedupe(noteSetId, new AbortController().signal, "test-org")
    // A stage that fails is caught inside the run, so check it reached the end.
    expect((await readSet(noteSetId)).pipelineStatus).toBe("done")
  }

  const read = async (id: string) => {
    const [row] = await connectTestDb().select().from(files).where(eq(files.id, id))
    return row
  }
  const readSet = async (id: string) => {
    const [row] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, id))
    return row
  }
  it("retains the director's corrected title through a new analysis", async () => {
    const set = await seedNoteSet()
    await seedPage(set, FLUTE, FLUTE_HASH)
    await seedPage(set, OBOE, OBOE_HASH)
    await updateNoteSetMetadata(set, { title: "Director's title" })
    await updateNoteSetMetadata(set, { composer: ["Test"] })
    await rerun(set)
    expect(await readSet(set)).toMatchObject({ title: "Director's title", titleManual: true })
    await updateNoteSetMetadata(set, { title: "" })
    expect((await readSet(set)).titleManual).toBe(false)
  })

  /** The names in the set's expected voices, sorted. */
  const expectedNames = async (noteSetId: string) => {
    const expected = ((await readSet(noteSetId)).expectedInstruments ?? []) as Array<{ name: string }>
    return expected.map((e) => e.name).sort()
  }
  /** The pairs the dedupe stage itself found in the last run. Voice dedupe comes after it. */
  const dedupeStagePairs = async (noteSetId: string) => {
    const [run] = await connectTestDb()
      .select()
      .from(stageRuns)
      .where(and(eq(stageRuns.noteSetId, noteSetId), eq(stageRuns.stage, "dedupe"), isNull(stageRuns.fileId)))
    return (run.result as { duplicates: unknown[] }).duplicates
  }

  /** Drag the page to "Ukategorisert", and say when that was. */
  async function takeOffVoice(id: string): Promise<Date> {
    await unassignVoicePage(id)
    const at = (await read(id)).voiceUnassignedAt
    if (!at) throw new Error("unassignVoicePage left no stamp")
    return at
  }
  const later = (at: Date) => new Date(at.getTime() + HOUR)

  const NO_VOICE = { assignedInstrument: null, assignedInstrumentSource: null }
  const OFF_VOICE = { pageCategory: null, pageCategorySource: "manual", ...NO_VOICE }

  it("stores what each page says about its place in its part, and keeps a dragged order", async () => {
    // seedPage puts line i at 40 + 50 * i of a 1000 px page: line 6 is in
    // the music, line 19 is the footer.
    const sheet = (top: string[], bar: string, footer: string) => {
      const lines = [...top, ...Array.from({ length: 20 - top.length }, () => "mf")]
      lines[6] = bar
      lines[19] = footer
      return lines
    }
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    // Scanned back side first, as in "Themes from Jurassic Park".
    const second = await seedPage(noteSetId, sheet(["Oboe"], "60", "Locomotive Chase - 2"), OBOE_HASH, { sortOrder: 1 })
    const first = await seedPage(
      noteSetId,
      sheet(["Locomotive Chase", "Oboe", "Arranged by John Doe"], "18", "Copyright © 2000 Belwin-Mills"),
      FLUTE_HASH,
      { sortOrder: 2 },
    )
    await rerun(noteSetId)

    expect(await read(second)).toMatchObject({
      assignedInstrument: { name: "oboe", pageIndex: 2 },
      cleanAnalysis: { isBlank: false, pageOrder: { page: 2, bar: 60 } },
    })
    expect((await read(first)).cleanAnalysis).toMatchObject({ isBlank: false, pageOrder: { first: true, bar: 18 } })
    const oboeRow = async () =>
      (await loadVoiceValidation(noteSetId))?.orderedRows.find((r) => r.instrument.name === "oboe")
    expect((await oboeRow())?.pages.map((p) => p.id)).toEqual([first, second])

    // A person drags page 2 in front: that order stays through a re-run.
    await reorderVoicePages([second, first])
    await rerun(noteSetId)
    expect((await read(second)).cleanAnalysis).toMatchObject({ pageOrder: { page: 2, bar: 60, manual: true } })
    expect((await oboeRow())?.pages.map((p) => p.id)).toEqual([second, first])

    // Moved to another voice, the page is placed by what it prints again.
    await updateAssignedInstrument(second, { name: "flute", key: "", voice: 1 })
    expect((await read(second)).cleanAnalysis).toMatchObject({ pageOrder: { page: 2, bar: 60 } })
    expect(((await read(second)).cleanAnalysis as { pageOrder: { manual?: boolean } }).pageOrder.manual).toBeUndefined()
  })

  it("stores the song numbers of a song book page, and its tempo mark as no bar number", async () => {
    // Line 2 and line 12 are in the music, line 4 is the tempo mark.
    const lines = ["18 Christmas Songs", "Flute", "5. Stille Nacht", "Arr.: Jan Petter Hansen", "= 92"]
    const page = [...lines, ...Array.from({ length: 7 }, () => "mf"), "6. Det kimer nå til julefest", "Andante = 84"]
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const book = await seedPage(noteSetId, page, FLUTE_HASH, { sortOrder: 1 })
    await rerun(noteSetId)
    const pageOrder = ((await read(book)).cleanAnalysis as { pageOrder?: { songs?: number[]; bar?: number } }).pageOrder
    expect(pageOrder?.songs).toEqual([5, 6])
    expect(pageOrder?.bar).toBeUndefined()
  })

  it("leaves a page taken off its voice with no voice, no category and no expected voice", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const oboe = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    await rerun(noteSetId)
    expect(await read(oboe)).toMatchObject({ pageCategory: "instrument", assignedInstrument: { name: "oboe" } })
    expect(await expectedNames(noteSetId)).toEqual(["flute", "oboe"])

    await takeOffVoice(oboe)
    await rerun(noteSetId)

    // The page still reads "Oboe", but analysis no longer stores it.
    expect(await read(oboe)).toMatchObject({ ...OFF_VOICE, duplicateOfId: null })
    expect(await expectedNames(noteSetId)).toEqual(["flute"])
  })

  it("keeps the page out of voice dedupe, so a new scan of it is not hidden", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const oboe = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    await rerun(noteSetId)
    const at = await takeOffVoice(oboe)
    // A rescan the dedupe stage does not match, only voice dedupe would.
    const rescan = await seedPage(noteSetId, part("Oboe", "p legato, a tempo"), OBOE_RESCAN_HASH, {
      sortOrder: 5,
      uploadedAt: later(at),
    })

    await rerun(noteSetId)

    expect(await dedupeStagePairs(noteSetId)).toEqual([])
    expect(await read(rescan)).toMatchObject({
      duplicateOfId: null,
      pageCategory: "instrument",
      assignedInstrument: { name: "oboe" },
    })
    expect(await read(oboe)).toMatchObject({ ...OFF_VOICE, duplicateOfId: null })
    expect(await expectedNames(noteSetId)).toEqual(["flute", "oboe"])

    // The other way round: back on its voice by hand, the old page is in the
    // voice again, and voice dedupe folds the rescan into it as before.
    await updateAssignedInstrument(oboe, { name: "oboe", key: "", voice: 1 })
    expect((await read(oboe)).voiceUnassignedAt).toBeNull()
    await rerun(noteSetId)
    expect(await dedupeStagePairs(noteSetId)).toEqual([])
    expect(await read(rescan)).toMatchObject({ duplicateOfId: oboe })
  })

  it("gives a scan made afterwards the page's place and its voice, so the voice is not missing", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, OVERVIEW, OVERVIEW_HASH, { sortOrder: 0 })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const oboe = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    await seedPage(noteSetId, TRUMPET, TRUMPET_HASH, { sortOrder: 3 })
    await rerun(noteSetId)
    expect((await readSet(noteSetId)).voiceSummary).toMatchObject({ found: 3, total: 3, missing: [] })

    const at = await takeOffVoice(oboe)
    expect((await readSet(noteSetId)).voiceSummary).toMatchObject({ missing: ["oboe"] })
    // The same page, scanned again.
    const rescan = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 9, uploadedAt: later(at) })

    await rerun(noteSetId)

    expect(await read(rescan)).toMatchObject({
      duplicateOfId: null,
      sortOrder: 2,
      pageCategory: "instrument",
      pageCategorySource: "auto",
      assignedInstrument: { name: "oboe" },
      assignedInstrumentSource: "auto",
    })
    expect(await read(oboe)).toMatchObject({ ...OFF_VOICE, duplicateOfId: rescan })
    expect((await readSet(noteSetId)).voiceSummary).toMatchObject({ found: 3, total: 3, missing: [] })
    expect(await expectedNames(noteSetId)).toEqual(["flute", "oboe", "trumpet"])
  })

  it("does not bring the voice back through a copy that was already there", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const copies = [
      await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 }),
      await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 3 }),
    ]
    await rerun(noteSetId)
    const rows = await Promise.all(copies.map(read))
    const used = rows.find((r) => r.duplicateOfId === null)
    const older = rows.find((r) => r.duplicateOfId !== null)
    if (!used || !older) throw new Error("the two oboe scans were not matched")
    expect(older.duplicateOfId).toBe(used.id)

    await takeOffVoice(used.id)
    // Twice: the second run starts from what the first one left.
    await rerun(noteSetId)
    await rerun(noteSetId)

    expect(await read(used.id)).toMatchObject({ ...OFF_VOICE, duplicateOfId: null })
    expect(await read(older.id)).toMatchObject({ ...NO_VOICE, duplicateOfId: used.id })
    expect(await expectedNames(noteSetId)).toEqual(["flute"])
  })

  it("does not bring the voice back through an older scan that only voice dedupe had matched", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const oboe = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    const older = await seedPage(noteSetId, part("Oboe", "p legato, a tempo"), OBOE_RESCAN_HASH, { sortOrder: 5 })
    await rerun(noteSetId)
    // Not a pair for the dedupe stage: voice dedupe made it the page's version.
    expect(await dedupeStagePairs(noteSetId)).toEqual([])
    expect(await read(older)).toMatchObject({ duplicateOfId: oboe })

    await takeOffVoice(oboe)
    // Twice: the second run starts from what the first one left.
    await rerun(noteSetId)
    await rerun(noteSetId)

    // Voice dedupe no longer sees the page, so only the kept link says the
    // older scan belongs to it. Without it the scan would be the oboe page.
    expect(await read(oboe)).toMatchObject({ ...OFF_VOICE, duplicateOfId: null })
    expect(await read(older)).toMatchObject({ ...NO_VOICE, pageCategory: null, duplicateOfId: oboe })
    expect(await expectedNames(noteSetId)).toEqual(["flute"])
  })

  it("stores no voice on a page a person made the cover or the overview, and leaves a voice set by hand", async () => {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const flute = await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const oboe = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    const trumpet = await seedPage(noteSetId, TRUMPET, TRUMPET_HASH, { sortOrder: 3 })
    await rerun(noteSetId)

    // "Bruk som forside" keeps the voice analysis gave the page until the next run.
    await updateCoverFile(noteSetId, oboe)
    expect(await read(oboe)).toMatchObject({ pageCategory: "cover", assignedInstrumentSource: "auto" })
    await db
      .update(files)
      .set({ pageCategory: "overview", pageCategorySource: "manual" })
      .where(eq(files.id, trumpet))
    // A voice by hand, on a page a person then called a cover.
    const byHand = { name: "piccolo", key: "", voice: 1 }
    await updateAssignedInstrument(flute, byHand)
    await db.update(files).set({ pageCategory: "cover", pageCategorySource: "manual" }).where(eq(files.id, flute))

    await rerun(noteSetId)

    expect(await read(oboe)).toMatchObject({ pageCategory: "cover", pageCategorySource: "manual", ...NO_VOICE })
    expect(await read(trumpet)).toMatchObject({ pageCategory: "overview", pageCategorySource: "manual", ...NO_VOICE })
    expect(await read(flute)).toMatchObject({
      pageCategory: "cover",
      assignedInstrument: byHand,
      assignedInstrumentSource: "manual",
    })
    const names = await expectedNames(noteSetId)
    expect(names).not.toContain("oboe")
    expect(names).not.toContain("trumpet")
  })

  // "Ny stemme" (lib/voice-create.ts): a part name the parser does not know.
  const BLR = part("RHYTHM GUIDE", "pp sostenuto, tenuto")
  const BLR_HASH = "3c3c3c3c3c3c3c3c"
  const BLR_2_HASH = "c3c3c3c3c3c3c3c3"
  const BLR_VOICE = { name: "rhythm guide", key: "", voice: 1 }
  const BLR_STORED = { ...BLR_VOICE, label: "RHYTHM GUIDE", group: "tuba-bass" }
  const manualRow = async (noteSetId: string) => {
    const summary = await loadVoiceValidation(noteSetId)
    return summary?.sections.flatMap((s) => s.rows.map((r) => ({ ...r, section: s.groupKey }))).find((r) => r.source === "manual")
  }

  it("makes a voice by hand that stays through a re-run, also with no pages", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, OVERVIEW, OVERVIEW_HASH, { sortOrder: 0 })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const first = await seedPage(noteSetId, BLR, BLR_HASH, { sortOrder: 2 })
    const second = await seedPage(noteSetId, part("RHYTHM GUIDE - 2", "ff pesante"), BLR_2_HASH, { sortOrder: 3 })
    await rerun(noteSetId)
    // The parser does not know the name: no voice.
    expect(await read(first)).toMatchObject(NO_VOICE)

    // A custom voice needs a section, and the refusal is a value.
    expect(await createVoice(first, { name: "RHYTHM GUIDE" })).toMatchObject({ ok: false })
    expect(await createVoice(first, { name: "RHYTHM GUIDE", group: "tuba-bass" })).toEqual({ ok: true })
    expect(await read(first)).toMatchObject({
      pageCategory: "instrument",
      assignedInstrument: BLR_STORED,
      assignedInstrumentSource: "manual",
    })
    const manual = ((await readSet(noteSetId)).expectedInstruments as Array<{ source?: string }>).filter(
      (e) => e.source === "manual",
    )
    expect(manual).toEqual([{ ...BLR_STORED, raw: "", source: "manual" }])

    // The second page typed in another case lands on the same voice, and a
    // page dropped on the row gets the label and the section stored for it.
    expect(await createVoice(second, { name: "rhythm guide", group: "annet" })).toEqual({ ok: true })
    expect((await read(second)).assignedInstrument).toEqual(BLR_STORED)
    await unassignVoicePage(second)
    await updateAssignedInstrument(second, BLR_VOICE)
    expect((await read(second)).assignedInstrument).toEqual(BLR_STORED)
    expect(((await readSet(noteSetId)).expectedInstruments as Array<{ source?: string }>).filter((e) => e.source === "manual")).toHaveLength(1)

    await rerun(noteSetId)
    expect((await read(first)).assignedInstrument).toEqual(BLR_STORED)
    expect(await manualRow(noteSetId)).toMatchObject({ section: "tuba-bass", label: "RHYTHM GUIDE", isMissing: false })
    expect((await manualRow(noteSetId))?.pages).toHaveLength(2)

    // With every page taken off it, the voice is still a row, and not missing.
    await unassignVoicePage(first)
    await unassignVoicePage(second)
    await rerun(noteSetId)
    expect(await manualRow(noteSetId)).toMatchObject({ section: "tuba-bass", pages: [], isMissing: false })
    const summary = (await readSet(noteSetId)).voiceSummary as { missing: string[] }
    expect(summary.missing).not.toContain("RHYTHM GUIDE")

    // "Fjern stemmen" takes the empty voice out, and a re-run does not bring it back.
    await removeVoice(noteSetId, BLR_VOICE)
    expect(await manualRow(noteSetId)).toBeUndefined()
    await rerun(noteSetId)
    expect(await expectedNames(noteSetId)).not.toContain("rhythm guide")
  })

  it("logs each voice made by hand with what the name became and the page's top lines", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, TRUMPET, TRUMPET_HASH, { sortOrder: 1 })
    const blr = await seedPage(noteSetId, BLR, BLR_HASH, { sortOrder: 2 })
    const unread = await seedPage(noteSetId, part("2nd B Trmpt", "f brillante"), OBOE_HASH, { sortOrder: 3 })
    const other = await seedPage(noteSetId, part("Tmpt", "p dolce"), FLUTE_HASH, { sortOrder: 4 })
    await rerun(noteSetId)

    await createVoice(blr, { name: "Rhythm Guide", group: "tuba-bass" })
    // The parser reads these, so they become normal voices: a new one, and
    // the one the set has.
    await createVoice(unread, { name: "2nd Bb Trumpet" })
    await createVoice(other, { name: "Trompet" })
    expect((await read(unread)).assignedInstrument).toEqual({ name: "trumpet", key: "Bb", voice: 2, group: "kornett-trompet" })
    expect((await read(other)).assignedInstrument).toMatchObject({ name: "trumpet", key: "Bb", voice: 1 })
    // Only the custom voice is added to the expected list by hand.
    expect(((await readSet(noteSetId)).expectedInstruments as Array<{ source?: string }>).filter((e) => e.source === "manual")).toHaveLength(1)

    const log = await connectTestDb().select().from(voiceNameCorrections).orderBy(asc(voiceNameCorrections.createdAt))
    expect(log.map((r) => [r.createdAs, r.newName, r.voiceId])).toEqual([
      ["custom", "Rhythm Guide", "rhythm guide||1|"],
      ["known", "2nd Bb Trumpet", "trumpet|Bb|2|"],
      ["existing", "Trompet", "trumpet|Bb|1|"],
    ])
    expect(log[0]).toMatchObject({
      noteSetId,
      orgId: "test-org",
      pageText: BLR.join("\n"),
      instrument: { name: "rhythm guide", key: "", voice: 1, group: "tuba-bass" },
    })
  })

  // Hal Leonard's extra bass part. The parser names it by its label
  // (`NAMED_PARTS`), so its pages get a voice with no one's help (set
  // 6Spjdm79JVYYfehz3Iy9q, 2026-11-12).
  it("gives a Bass Line Reinforcement page its own voice under Tuba/Bass", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, OVERVIEW, OVERVIEW_HASH, { sortOrder: 0 })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const page = await seedPage(noteSetId, part("BASS LINE REINFORCEMENT", "pp sostenuto, tenuto"), BLR_HASH, { sortOrder: 2 })
    await rerun(noteSetId)

    expect(await read(page)).toMatchObject({
      pageCategory: "instrument",
      assignedInstrument: { name: "bass line reinforcement", key: "", voice: 1, label: "Bass Line Reinforcement", group: "tuba-bass" },
      assignedInstrumentSource: "auto",
    })
    const summary = await loadVoiceValidation(noteSetId)
    const row = summary?.sections.flatMap((s) => s.rows.map((r) => ({ ...r, section: s.groupKey }))).find((r) => r.label === "Bass Line Reinforcement")
    expect(row).toMatchObject({ section: "tuba-bass", isMissing: false })
    expect(row?.pages).toHaveLength(1)
  })

  // A label the scanner cut at the left edge (docs/spec.md, *A label cut at
  // the left edge*; set rgvFSS4Ao0BPPYCjjuIaz, 2026-11-12).
  it("keeps the parts of a flex set apart, and shows the part that has no sheet", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const sheet = (label: string, partLine: string, own: string) => [label, partLine, "Evening Song", own]
    // Two horn sheets with the same layout: one voice before the part was kept.
    const part3 = await seedPage(noteSetId, sheet("F Horn", "Part 3 in F", "mp dolce"), OBOE_HASH, { sortOrder: 1 })
    const part4 = await seedPage(noteSetId, sheet("F Horn", "Part 4 in F", "mf marcato"), OBOE_RESCAN_HASH, { sortOrder: 2 })
    const flute = await seedPage(noteSetId, sheet("Flute", "Part 1 in C", "pp"), FLUTE_HASH, { sortOrder: 3 })
    const fluteLater = await seedPage(noteSetId, ["Flute - 2", "Evening Song", "ff con fuoco"], TRUMPET_HASH, { sortOrder: 4 })
    await connectTestDb()
      .update(noteSets)
      .set({ voiceNames: { "flute|C|1|": "Fløyte" } })
      .where(eq(noteSets.id, noteSetId))
    await rerun(noteSetId)

    expect(await read(part3)).toMatchObject({ duplicateOfId: null, assignedInstrument: { name: "horn", part: "3" } })
    expect(await read(part4)).toMatchObject({ duplicateOfId: null, assignedInstrument: { name: "horn", part: "4" } })
    expect(await read(flute)).toMatchObject({ assignedInstrument: { name: "flute", part: "1" } })
    expect(await read(fluteLater)).toMatchObject({ assignedInstrument: { name: "flute", part: "1", pageIndex: 2 } })
    expect(await readSet(noteSetId)).toMatchObject({
      voiceNames: { "flute|C|1||1": "Fløyte" },
      voiceSummary: { missing: ["Part 2"], hasOverview: false, hasFlexParts: true },
    })

    // A page put on the missing part fills it, and a re-run keeps it there.
    await updateAssignedInstrument(part4, { name: "part 2", key: "", voice: 1, label: "Part 2", part: "2" })
    await rerun(noteSetId)
    expect(await read(part4)).toMatchObject({ assignedInstrument: { name: "part 2", part: "2", label: "Part 2" } })
    expect((await readSet(noteSetId)).voiceSummary).toMatchObject({ missing: [] })
  })

  it("gives a page whose label was cut off the one voice of the set that fits", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    /** A music page, as the clean stage marks one: only such a page is read this way. */
    const seedSheet = async (lines: string[], imageHash: string, sortOrder: number) => {
      const id = await seedPage(noteSetId, lines, imageHash, { sortOrder })
      await connectTestDb()
        .update(files)
        .set({ cleanAnalysis: { isBlank: false, imageType: "sheet" } })
        .where(eq(files.id, id))
      return id
    }
    await seedPage(noteSetId, OVERVIEW, OVERVIEW_HASH, { sortOrder: 0 })
    await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 1 })
    const trumpet = await seedPage(noteSetId, TRUMPET, TRUMPET_HASH, { sortOrder: 2 })
    // The only flute page, "Flute" cut to "lute": the instrument list has the voice.
    const flute = await seedSheet(part("lute", "mf cresc. poco a poco"), FLUTE_HASH, 3)
    // A second scan of the trumpet page, "Bb Trumpet" cut to "umpet": too far
    // from the first for the dedupe stage, near enough for voice dedupe.
    const cutTrumpet = await seedSheet(part("umpet", "f marcato sempre"), "0ff00ff00ff00000", 4)
    // A page with nothing left of its label stays unplaced.
    const unread = await seedSheet(part("E", "pp misterioso"), BLR_HASH, 5)

    await rerun(noteSetId)

    expect(await read(flute)).toMatchObject({
      duplicateOfId: null,
      pageCategory: "instrument",
      assignedInstrument: { name: "flute", voice: 1 },
      assignedInstrumentSource: "auto",
    })
    // Read as the trumpet part, so voice dedupe made it a version of the whole scan.
    expect(await read(cutTrumpet)).toMatchObject({ duplicateOfId: trumpet })
    expect(await read(trumpet)).toMatchObject({ duplicateOfId: null, assignedInstrument: { name: "trumpet", key: "Bb" } })
    expect(await read(unread)).toMatchObject({ duplicateOfId: null, pageCategory: null, assignedInstrument: null })
    expect((await readSet(noteSetId)).voiceSummary).toMatchObject({ found: 3, total: 3, missing: [], unplaced: 1 })
  })

  // lib/later-scan.ts. The kept link holds the older version to the page.
  it("puts the back of a sheet on its front's voice, and leaves one a person placed or took off", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const db = connectTestDb()
    const ids: string[] = []
    // Front first in the file, as a feeder with the pile face up gives them.
    const labels = ["Flute", "Oboe", "Bb Trumpet", "Bassoon"]
    const FAR_APART = [
      "5555555555555555", "3333333333333333", "6666666666666666", "0f0f0f0f0f0f0f0f",
      "5a5a5a5a5a5a5a5a", "3c3c3c3c3c3c3c3c", "6969696969696969", "00ff00ff00ff00ff",
    ]
    for (const [i, label] of labels.entries()) {
      for (const lines of [part(label, `front ${i}`), [`Tempo di Valse ${i}`, "poco a poco"]]) {
        const n = ids.length
        const id = await seedPage(noteSetId, lines, FAR_APART[n], { sortOrder: n })
        await db
          .update(files)
          .set({ sourceId: "scan", sourcePageNumber: n + 1, cleanAnalysis: { isBlank: false, imageType: "sheet" } })
          .where(eq(files.id, id))
        ids.push(id)
      }
    }
    await rerun(noteSetId)
    expect(await read(ids[1])).toMatchObject({
      duplicateOfId: null,
      pageCategory: "instrument",
      assignedInstrument: { name: "flute", voice: 1, pageIndex: 2 },
      assignedInstrumentSource: "auto",
    })

    await unassignVoicePage(ids[1])
    await updateAssignedInstrument(ids[3], { name: "tuba", key: "", voice: 1 })
    await rerun(noteSetId)
    expect(await read(ids[1])).toMatchObject(OFF_VOICE)
    expect(await read(ids[3])).toMatchObject({ assignedInstrument: { name: "tuba" }, assignedInstrumentSource: "manual" })
    // The moved page does not stop the rule for the rest of the file.
    expect(await read(ids[5])).toMatchObject({ assignedInstrument: { name: "trumpet" }, assignedInstrumentSource: "auto" })
  })

  it("keeps a page marked for a new scan in use over its older version, also one only voice dedupe had matched", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const first = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    const second = await seedPage(noteSetId, part("Oboe", "p legato, a tempo"), OBOE_RESCAN_HASH, { sortOrder: 5 })
    await rerun(noteSetId)
    expect(await dedupeStagePairs(noteSetId)).toEqual([])
    expect(await read(second)).toMatchObject({ duplicateOfId: first })

    // "Foretrekk denne" on the second scan, then "Trenger ny skann" on the page.
    await swapDuplicatePrimary(second, first)
    expect(await markRescan(noteSetId, [second], true)).toEqual({ changed: 1 })
    // Twice: the second run starts from what the first one left.
    await rerun(noteSetId)
    await rerun(noteSetId)

    const page = await read(second)
    expect(page).toMatchObject({ duplicateOfId: null, pageCategory: "instrument", sortOrder: 2 })
    expect(page.assignedInstrument).toMatchObject({ name: "oboe" })
    expect(page.rescanRequestedAt).not.toBeNull()
    expect(await read(first)).toMatchObject({ ...NO_VOICE, duplicateOfId: second })
    expect(await expectedNames(noteSetId)).toEqual(["flute", "oboe"])
  })

  it("gives a page marked for a new scan to a later scan that only voice dedupe matches", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const flagged = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    await rerun(noteSetId)
    // A voice a person set by hand (the one the page reads) goes along to the new scan.
    const byHand = { name: "oboe", key: "", voice: 1 }
    await updateAssignedInstrument(flagged, byHand)
    expect(await markRescan(noteSetId, [flagged], true)).toEqual({ changed: 1 })
    const at = (await read(flagged)).rescanRequestedAt
    if (!at) throw new Error("markRescan left no stamp")
    const rescan = await seedPage(noteSetId, part("Oboe", "p legato, a tempo"), OBOE_RESCAN_HASH, {
      sortOrder: 5,
      uploadedAt: later(at),
    })

    await rerun(noteSetId)

    expect(await dedupeStagePairs(noteSetId)).toEqual([])
    expect(await read(rescan)).toMatchObject({
      duplicateOfId: null,
      sortOrder: 2,
      assignedInstrument: byHand,
      assignedInstrumentSource: "manual",
      rescanRequestedAt: null,
    })
    expect(await read(flagged)).toMatchObject({ duplicateOfId: rescan, handedOverToId: rescan })

    // The page hands over once: a place a person then gives the new scan
    // stays through the next re-runs, which pair the two again.
    await connectTestDb().update(files).set({ sortOrder: 7 }).where(eq(files.id, rescan))
    await rerun(noteSetId)
    await rerun(noteSetId)

    expect(await read(rescan)).toMatchObject({ duplicateOfId: null, sortOrder: 7, assignedInstrument: byHand })
    expect(await read(flagged)).toMatchObject({ duplicateOfId: rescan, handedOverToId: rescan })
    expect(await expectedNames(noteSetId)).toEqual(["flute", "oboe"])
  })

  it("keeps every song of a song book under its part, and still hides a second scan of one", async () => {
    // One part of a song book: every page has the same layout, so the images
    // are near each other (8 bits here), and only the numbered title tells
    // the songs apart (*18 Christmas Songs* in production, 2026-12-10).
    const song = (title: string) => ["Oboe", "18 Christmas Songs", title, "mf dolce"]
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const six = await seedPage(noteSetId, song("6. Il Est Né Le Divin Enfant"), "00ff00ff00ff00ff", { sortOrder: 1 })
    const eleven = await seedPage(noteSetId, song("11. O Holy Night"), "00ff00ff00ff0000", { sortOrder: 2 })
    const fifteen = await seedPage(noteSetId, song("15. Still, Still, Still"), "00ff00ff000000ff", { sortOrder: 3 })
    // One bit from song 6 and seven from song 11, and it prints song 11.
    const elevenAgain = await seedPage(noteSetId, song("11. O Holy Night"), "00ff00ff00ff007f", { sortOrder: 4 })

    await rerun(noteSetId)

    for (const id of [six, eleven, fifteen]) {
      expect(await read(id)).toMatchObject({ duplicateOfId: null, assignedInstrument: { name: "oboe", voice: 1 } })
    }
    expect((await read(elevenAgain)).duplicateOfId).toBe(eleven)
  })

  it("keeps a page marked for a new scan in use over an older scan that voice dedupe matches only now", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    await seedPage(noteSetId, FLUTE, FLUTE_HASH, { sortOrder: 1 })
    const older = await seedPage(noteSetId, OBOE, OBOE_HASH, { sortOrder: 2 })
    await rerun(noteSetId)
    // A second scan from the same time, marked before any run paired the two.
    const flagged = await seedPage(noteSetId, part("Oboe", "p legato, a tempo"), OBOE_RESCAN_HASH, { sortOrder: 5 })
    expect(await markRescan(noteSetId, [flagged], true)).toEqual({ changed: 1 })

    // Twice: the second run starts from what the first one left.
    for (const _ of [1, 2]) {
      await rerun(noteSetId)

      // Voice dedupe alone would pick the older scan: it comes first in the set.
      expect(await dedupeStagePairs(noteSetId)).toEqual([])
      const page = await read(flagged)
      expect(page).toMatchObject({ duplicateOfId: null, sortOrder: 5, assignedInstrument: { name: "oboe" } })
      expect(page.rescanRequestedAt).not.toBeNull()
      expect(await read(older)).toMatchObject({ ...NO_VOICE, duplicateOfId: flagged })
    }
    expect(await expectedNames(noteSetId)).toEqual(["flute", "oboe"])
  })
})
