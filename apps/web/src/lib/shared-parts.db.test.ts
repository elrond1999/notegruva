/**
 * Shared parts through the real Phase 2 (dedupe, analyze, store) on seeded
 * OCR, as "A Snowy Christmas Day" printed them. No model is called: without
 * an API key analysis works from its heuristics alone.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { asc, eq } from "drizzle-orm"
import type { AssignedInstrument, PageEntry } from "@/app/_components/types"
import {
  computeVoiceValidationSummary,
  type ExpectedInstrument,
} from "@/app/notesett/[id]/_components/voice-validation-summary"
import { files, noteSets, stageRuns } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"

vi.mock("@/lib/auth", () => ({
  getOrgId: vi.fn(async () => "test-org"),
  getOrganizationName: vi.fn(async () => "Org"),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: vi.fn(async () => ({})) }))

const { runDedupe } = await import("@/lib/run-dedupe")
const { resetNoteSetAnalysis } = await import("@/lib/note-set-ready")

describe.skipIf(!hasTestDb)("shared parts, through a real analysis", () => {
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

  const TITLE = "A Snowy Christmas Day"
  const LIST = [
    "Instrumentation",
    "C Flute-Piccolo. . .. . .",
    "Bb Clarinet I . . .",
    "Bassoon . . .",
    "Bb Trumpet I ...",
    "Trombones . . .",
    "Baritone B.C. . .",
    "Tuba . . .",
    "Percussion......",
  ]

  // dHashes far apart, so only copies of one page ever look alike.
  const HASH = {
    list: "f0f0f0f0f0f0f0f0",
    shared: "ff00ff00ff00ff00",
    flute: "00ff00ff00ff00ff",
    tuba: "0ff00ff00ff00ff0",
    trumpet: "3c3c3c3c3c3c3c3c",
    percussion: "aaaa5555aaaa5555",
    // 12 bits from `percussion`: too far for the dedupe stage (5 bits), near
    // enough for voice dedupe (15 bits).
    percussionRescan: "aaaa5555aaaa5aaa",
    percussionPage2: "c3c3c3c3c3c3c3c3",
  }

  /** A page that finished Phase 1. Its lines sit right under each other, as
   *  the lines of a printed label do. */
  async function seedPage(noteSetId: string, lines: string[], imageHash: string, sortOrder: number) {
    const db = connectTestDb()
    const id = await seedFile({ noteSetId, status: "done", cleanAnalysis: { isBlank: false }, sortOrder })
    await db
      .update(files)
      .set({ createdAt: new Date(Date.now() - (100 - sortOrder) * 60_000) })
      .where(eq(files.id, id))
    const ocr = lines.map((text, i) => ({ text, centerY: 40 + i * 15, height: 12 }))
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

  async function analyze(noteSetId: string) {
    await resetNoteSetAnalysis(noteSetId)
    await connectTestDb()
      .insert(stageRuns)
      .values([
        { id: `dedupe-${noteSetId}`, stage: "dedupe", noteSetId, status: "pending" },
        { id: `analyze-${noteSetId}`, stage: "analyze", noteSetId, status: "blocked" },
        { id: `store-${noteSetId}`, stage: "store", noteSetId, status: "blocked" },
      ])
    await runDedupe(noteSetId, new AbortController().signal, "test-org")
    const [set] = await connectTestDb().select().from(noteSets).where(eq(noteSets.id, noteSetId))
    // A stage that fails is caught inside the run, so check it reached the end.
    expect(set.pipelineStatus).toBe("done")
    const rows = await connectTestDb()
      .select()
      .from(files)
      .where(eq(files.noteSetId, noteSetId))
      .orderBy(asc(files.sortOrder))
    return { set, rows, byId: new Map(rows.map((r) => [r.id, r])) }
  }

  const category = (value: string | null): PageEntry["pageCategory"] =>
    value === "instrument" || value === "overview" || value === "cover" ? value : null

  /** The voice table, as the set's page builds it from the stored rows. */
  function voiceTable(result: Awaited<ReturnType<typeof analyze>>) {
    const pages: PageEntry[] = result.rows
      .filter((r) => !r.duplicateOfId && !r.ignoredAt)
      .map((r) => ({
        id: r.id,
        name: r.id,
        jobId: "job",
        cleanStatus: "done",
        activeStage: null,
        pageCategory: category(r.pageCategory),
        assignedInstrument: r.assignedInstrument as AssignedInstrument | null,
      }))
    return computeVoiceValidationSummary(result.set.expectedInstruments as ExpectedInstrument[] | null, pages)
  }

  it("files a sheet for three instruments as one voice and reports none of them missing", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const list = await seedPage(noteSetId, LIST, HASH.list, 1)
    const shared = await seedPage(noteSetId, ["Trombones", "Baritone BC", "Bassoon", TITLE, "mf legato"], HASH.shared, 2)
    const flute = await seedPage(noteSetId, ["Flute", "Piccolo", TITLE, "p dolce"], HASH.flute, 3)
    const tuba = await seedPage(noteSetId, ["Tuba", TITLE, "f marcato"], HASH.tuba, 4)

    const result = await analyze(noteSetId)

    expect(result.byId.get(list)).toMatchObject({ pageCategory: "overview", assignedInstrument: null })
    // Before: three names made this page an overview with no voice.
    expect(result.byId.get(shared)).toMatchObject({
      pageCategory: "instrument",
      assignedInstrument: {
        name: "trombone+baritone+bassoon",
        label: "Trombones / Baritone BC / Bassoon",
        voice: 1,
        group: "trombone",
      },
    })
    expect(result.byId.get(flute)).toMatchObject({
      pageCategory: "instrument",
      assignedInstrument: { name: "flute+piccolo", label: "Flute / Piccolo", group: "floyte" },
    })
    expect(result.byId.get(tuba)).toMatchObject({ assignedInstrument: { name: "tuba" } })

    const expected = result.set.expectedInstruments as ExpectedInstrument[]
    expect(expected.find((e) => e.name === "flute+piccolo")).toMatchObject({
      source: "overview",
      label: "C Flute-Piccolo",
    })
    expect(expected.map((e) => e.name)).not.toContain("piccolo")
    expect(expected.find((e) => e.name === "trombone+baritone+bassoon")).toMatchObject({
      source: "scan-only",
      label: "Trombones / Baritone BC / Bassoon",
    })

    const table = voiceTable(result)
    // Clarinet, trumpet and percussion were never scanned. Trombone, baritone
    // and bassoon are on the shared sheet, flute and piccolo on theirs.
    expect(table.missingNames.sort()).toEqual(["clarinet (Bb)", "percussion", "trumpet (Bb)"])
    const rows = table.sections.flatMap((s) => s.rows)
    const sharedRow = rows.find((r) => r.instrument.name === "trombone+baritone+bassoon")
    expect(sharedRow).toMatchObject({ label: "Trombones / Baritone BC / Bassoon", group: "trombone" })
    expect(sharedRow?.pages.map((p) => p.id)).toEqual([shared])
    expect(rows.find((r) => r.instrument.name === "flute+piccolo")?.pages.map((p) => p.id)).toEqual([flute])
  })

  it("keeps a shared sheet and a plain part of its first instrument as two voices", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const shared = await seedPage(noteSetId, ["1st Bb Cornet/Trumpet", TITLE, "mf legato"], HASH.shared, 1)
    const plain = await seedPage(noteSetId, ["1st Bb Trumpet", TITLE, "f marcato"], HASH.trumpet, 2)

    const result = await analyze(noteSetId)

    expect(result.byId.get(shared)).toMatchObject({
      duplicateOfId: null,
      assignedInstrument: { name: "cornet+trumpet", key: "Bb", voice: 1, label: "1st Bb Cornet/Trumpet" },
    })
    expect(result.byId.get(plain)).toMatchObject({
      duplicateOfId: null,
      assignedInstrument: { name: "trumpet", key: "Bb", voice: 1 },
    })
    const rows = voiceTable(result).sections.flatMap((s) => s.rows)
    expect(rows.map((r) => r.label).sort()).toEqual(["1st Bb Cornet/Trumpet", "trumpet (Bb)"])
  })

  it("files every scan of a percussion page with a stacked label under one percussion voice", async () => {
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const music = [TITLE, "Moderato", "mf", "cresc."]
    const first = await seedPage(
      noteSetId,
      ["Snare Drum", "Cymbals", "Bass Drum", "Sleigh Bells", "Temple Blocks", ...music],
      HASH.percussion,
      1,
    )
    // The same page scanned again with the left edge cut.
    const rescan = await seedPage(
      noteSetId,
      ["uare Drum", "ymbals", "Bass Drum", "Sleigh Bells", "Temple Blocks", ...music],
      HASH.percussionRescan,
      2,
    )
    const second = await seedPage(noteSetId, [`Page 2 - Percussion - ${TITLE}`, "ff", "rit."], HASH.percussionPage2, 3)

    const result = await analyze(noteSetId)

    // Before: the scans were filed as snare drum and bass drum, and page 2 as
    // percussion voice 2. Now they are one voice, so the two scans of page 1
    // are seen as versions of one page.
    const hidden = [first, rescan].filter((id) => result.byId.get(id)?.duplicateOfId)
    expect(hidden).toHaveLength(1)
    const shown = [first, rescan].find((id) => !hidden.includes(id))
    expect(result.byId.get(shown ?? "")?.assignedInstrument).toMatchObject({
      name: "percussion",
      voice: 1,
      group: "slagverk",
    })
    expect(result.byId.get(second)?.assignedInstrument).toMatchObject({ name: "percussion", voice: 1, pageIndex: 2 })

    const rows = voiceTable(result).sections.flatMap((s) => s.rows)
    expect(rows).toHaveLength(1)
    expect(rows[0].pages).toHaveLength(2)
  })
})
