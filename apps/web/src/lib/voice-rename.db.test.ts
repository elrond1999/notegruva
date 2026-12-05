import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { asc, eq } from "drizzle-orm"
import { files, noteSets, voiceNameCorrections } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { mergeVoice, otherSetsVoiceNames, saveVoiceName } from "./voice-rename.js"
import { voiceNameId } from "./voice-names.js"
import { refreshVoiceSummary } from "./voice-summary.js"

const percussion1 = { name: "percussion", key: "", voice: 1, group: "slagverk" }
const id = voiceNameId(percussion1)

describe.skipIf(!hasTestDb)("saveVoiceName", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  async function stored(noteSetId: string) {
    const db = connectTestDb()
    const [row] = await db.select({ v: noteSets.voiceNames, org: noteSets.orgId }).from(noteSets).where(eq(noteSets.id, noteSetId))
    return row
  }

  it("stores the name, logs the change, skips a no-op and resets on empty", async () => {
    const db = connectTestDb()
    const set = await seedNoteSet({ title: "The Great Locomotive Chase" })
    const { org: orgId } = await stored(set)
    const base = {
      orgId,
      noteSetId: set,
      instrument: percussion1,
      detectedName: "Mallet Percussion (Bells, Xylophone)",
      overviewRaw: "Mallet Percussion (Bells, Xylophone)",
    }

    expect(await saveVoiceName({ ...base, name: " Percussion  I " })).toBe("Percussion I")
    expect((await stored(set)).v).toEqual({ [id]: "Percussion I" })
    await saveVoiceName({ ...base, name: "Percussion I" })
    // The detected name typed back is a reset, and so is an empty one.
    expect(await saveVoiceName({ ...base, name: "Mallet Percussion (Bells, Xylophone)" })).toBeNull()
    expect((await stored(set)).v).toBeNull()

    const log = await db.select().from(voiceNameCorrections).orderBy(asc(voiceNameCorrections.createdAt))
    expect(log.map((r) => [r.previousName, r.newName])).toEqual([
      ["Mallet Percussion (Bells, Xylophone)", "Percussion I"],
      ["Percussion I", null],
    ])
    expect(log[0]).toMatchObject({ voiceId: id, instrument: percussion1 })
  })

  it("keeps other voices' names when one changes", async () => {
    const set = await seedNoteSet({ voiceNames: { other: "Fløyte I" } })
    const { org: orgId } = await stored(set)
    await saveVoiceName({ orgId, noteSetId: set, instrument: percussion1, name: "Slagverk 1", detectedName: "Percussion", overviewRaw: null })
    expect((await stored(set)).v).toEqual({ other: "Fløyte I", [id]: "Slagverk 1" })
  })

  it("stores the name under the pages' own voice too, and resets both", async () => {
    const set = await seedNoteSet()
    const { org: orgId } = await stored(set)
    // Overview says "Clarinet in Bb 1"; the page was read without a key.
    const row = { name: "clarinet", key: "Bb", voice: 1 }
    const page = { name: "clarinet", key: "", voice: 1 }
    const base = { orgId, noteSetId: set, instrument: row, pageVoices: [page], detectedName: "Clarinet  in Bb 1", overviewRaw: null }
    await saveVoiceName({ ...base, name: "Klarinett 1" })
    expect((await stored(set)).v).toEqual({ [voiceNameId(row)]: "Klarinett 1", [voiceNameId(page)]: "Klarinett 1" })
    // The detected name typed back resets, even with OCR's double space.
    expect(await saveVoiceName({ ...base, name: "Clarinet in Bb 1" })).toBeNull()
    expect((await stored(set)).v).toBeNull()
  })

  it("does nothing for a set of another org", async () => {
    const set = await seedNoteSet()
    expect(await saveVoiceName({ orgId: "org_other", noteSetId: set, instrument: percussion1, name: "X", detectedName: "Percussion", overviewRaw: null })).toBeNull()
    expect((await stored(set)).v).toBeNull()
  })
})

describe.skipIf(!hasTestDb)("otherSetsVoiceNames", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  it("reads the renames of the org's other sets only", async () => {
    const self = await seedNoteSet({ voiceNames: { [id]: "Mine" } })
    await seedNoteSet({ voiceNames: { [id]: "Slagverk 1" } })
    await seedNoteSet()
    await seedNoteSet({ orgId: "org_other", voiceNames: { [id]: "Theirs" } })
    expect(await otherSetsVoiceNames("test-org", self)).toEqual([{ [id]: "Slagverk 1" }])
  })
})

describe.skipIf(!hasTestDb)("mergeVoice", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
  })

  const mallets = { name: "mallet percussion", key: "", voice: 1, group: "slagverk" }
  const malletsId = voiceNameId(mallets)

  async function assign(fileId: string, instrument: Record<string, unknown>) {
    const db = connectTestDb()
    await db
      .update(files)
      .set({ pageCategory: "instrument", assignedInstrument: instrument, assignedInstrumentSource: "auto" })
      .where(eq(files.id, fileId))
  }

  it("moves the pages, drops the rename, hides the voice and logs the merge", async () => {
    const db = connectTestDb()
    // The overview lists both; the mallet row holds pages that are Percussion I.
    const set = await seedNoteSet({
      expectedInstruments: [
        { ...mallets, raw: "Mallet Percussion", source: "overview" },
        { name: "percussion", key: "", voice: 1, raw: "Percussion I", source: "overview" },
      ],
      voiceNames: { [malletsId]: "Perc" },
    })
    const a = await seedFile({ noteSetId: set })
    const b = await seedFile({ noteSetId: set })
    const elsewhere = await seedFile({ noteSetId: await seedNoteSet() })
    await assign(a, { ...mallets, pageIndex: 1 })
    await assign(b, { ...mallets, pageIndex: 2 })
    await assign(elsewhere, mallets)

    const moved = await mergeVoice({
      orgId: "test-org",
      noteSetId: set,
      instrument: mallets,
      fileIds: [a, b, elsewhere],
      target: percussion1,
      targetName: "Percussion I",
      detectedName: "Mallet Percussion",
      overviewRaw: "Mallet Percussion",
    })
    expect(moved).toBe(2)

    const pages = await db.select().from(files).orderBy(asc(files.id))
    const byId = new Map(pages.map((p) => [p.id, p]))
    expect(byId.get(a)).toMatchObject({
      assignedInstrument: { name: "percussion", key: "", voice: 1, group: "slagverk", pageIndex: 1 },
      assignedInstrumentSource: "manual",
    })
    expect(byId.get(b)?.assignedInstrument).toMatchObject({ name: "percussion", pageIndex: 2 })
    // A page of another set is never touched.
    expect(byId.get(elsewhere)?.assignedInstrument).toMatchObject({ name: "mallet percussion" })

    const [row] = await db.select().from(noteSets).where(eq(noteSets.id, set))
    expect(row.voiceNames).toBeNull()
    expect(row.mergedVoices).toEqual({ [malletsId]: id })

    const [log] = await db.select().from(voiceNameCorrections)
    expect(log).toMatchObject({ voiceId: malletsId, previousName: "Perc", newName: "Percussion I", mergedInto: id })

    // The empty mallet row is not a missing voice.
    const summary = await refreshVoiceSummary(set)
    expect(summary).toMatchObject({ found: 1, total: 1, missing: [] })
  })

  it("hides every voice of a multi-voice overview line", async () => {
    const db = connectTestDb()
    const horn = (voice: number) => ({ name: "horn", key: "F", voice, raw: "1st & 2nd Horns", source: "overview" })
    const set = await seedNoteSet({
      expectedInstruments: [horn(1), horn(2), { name: "percussion", key: "", voice: 1, raw: "Percussion I", source: "overview" }],
    })
    await mergeVoice({
      orgId: "test-org",
      noteSetId: set,
      instrument: { name: "horn", key: "F", voice: 1 },
      fileIds: [],
      target: percussion1,
      targetName: "Percussion I",
      detectedName: "1st & 2nd Horns",
      overviewRaw: "1st & 2nd Horns",
    })
    const [row] = await db.select({ m: noteSets.mergedVoices }).from(noteSets).where(eq(noteSets.id, set))
    expect(row.m).toEqual({ "horn|F|1|": id, "horn|F|2|": id })
    expect(await refreshVoiceSummary(set)).toMatchObject({ missing: ["percussion"] })
  })

  it("makes the target a voice again when it was merged away before", async () => {
    const db = connectTestDb()
    const set = await seedNoteSet({ mergedVoices: { [id]: malletsId } })
    await mergeVoice({
      orgId: "test-org",
      noteSetId: set,
      instrument: mallets,
      fileIds: [],
      target: percussion1,
      targetName: "Percussion I",
      detectedName: "Mallet Percussion",
      overviewRaw: null,
    })
    const [row] = await db.select({ m: noteSets.mergedVoices }).from(noteSets).where(eq(noteSets.id, set))
    expect(row.m).toEqual({ [malletsId]: id })
  })

  it("does nothing for a set of another org", async () => {
    const set = await seedNoteSet()
    const page = await seedFile({ noteSetId: set })
    await assign(page, mallets)
    expect(
      await mergeVoice({
        orgId: "org_other",
        noteSetId: set,
        instrument: mallets,
        fileIds: [page],
        target: percussion1,
        targetName: "Percussion I",
        detectedName: "Mallet Percussion",
        overviewRaw: null,
      }),
    ).toBe(0)
  })
})
