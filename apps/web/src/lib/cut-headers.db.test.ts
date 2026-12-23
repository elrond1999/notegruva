import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import { PDFDocument } from "pdf-lib"
import sharp from "sharp"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { files, ingestBatches, noteSets, stageRuns } from "../db/schema.js"

const blobs = new Map<string, Buffer>()
const read = async (id: string, category: string) => {
  const blob = blobs.get(`${category}/${id}`)
  if (!blob) throw new Error(`no ${category} blob`)
  return blob
}
const storage = {
  read,
  readHead: async (id: string, category: string, bytes: number) => (await read(id, category)).subarray(0, bytes),
  upload: async (id: string, category: string, data: Buffer) => {
    blobs.set(`${category}/${id}`, data)
    return `new/${category}/${id}`
  },
}
vi.mock("@/lib/storage", () => ({ getStorage: () => storage }))

const { findCutHeaders, pagesInUse, restoreCutHeaders } = await import("./cut-headers.js")
const { requeueEditedPages } = await import("./image-edits.js")
const { restoreCutHeadersCommand } = await import("../ops/commands/restore-cut-headers.js")

const WIDTH = 800
const HEIGHT = 1131
/** The header's rows, and where the music starts. */
const HEADER = { top: 50, height: 9 }
const MUSIC = 110

/** One page: "Flute" as small as on a real sheet, and six staves under it. */
async function scan(opts: { header: boolean }): Promise<Buffer> {
  const pixels = Buffer.alloc(WIDTH * HEIGHT, 255)
  if (opts.header) {
    for (let y = HEADER.top; y < HEADER.top + HEADER.height; y++) {
      for (let x = 174; x < 199; x++) if (x % 3 !== 0) pixels[y * WIDTH + x] = 20
    }
  }
  for (let system = 0; system < 6; system++) {
    for (let line = 0; line < 5; line++) {
      const y = MUSIC + system * 150 + line * 8
      pixels.fill(20, y * WIDTH + 80, y * WIDTH + WIDTH - 80)
    }
  }
  return sharp(pixels, { raw: { width: WIDTH, height: HEIGHT, channels: 1 } }).png().toBuffer()
}

async function pdfOf(...pages: Buffer[]): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (const png of pages) {
    doc.addPage([WIDTH, HEIGHT]).drawImage(await doc.embedPng(png), { x: 0, y: 0, width: WIDTH, height: HEIGHT })
  }
  return Buffer.from(await doc.save())
}

/** The crop as it was: from 25 rows above the music, so the header is gone. */
const OLD_CROP = { left: 55, top: MUSIC - 25, width: 690, height: 850 }

describe.skipIf(!hasTestDb)("restoring cut headers (DB integration)", () => {
  let set: string

  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    blobs.clear()
    set = await seedNoteSet({ orgId: "org", title: "Loch Lomond" })
    blobs.set("source/scan", await pdfOf(await scan({ header: true }), await scan({ header: false })))
  })

  async function seedPage(page: number, over: Partial<typeof files.$inferInsert> = {}, size = OLD_CROP) {
    const id = await seedFile({
      noteSetId: set,
      sortOrder: page,
      status: "done",
      sourceId: "scan",
      sourcePageNumber: page,
      cleanedBlobUrl: "old",
      cleanAnalysis: { orientation: 0, skewDeg: 0, crop: OLD_CROP, imageType: "sheet", rehearsalMarks: ["A"], pageOrder: { manual: true } },
      withStages: true,
    })
    const blank = { create: { width: size.width, height: size.height, channels: 3 as const, background: "#ffffff" } }
    blobs.set(`cleaned/${id}`, await sharp(blank).png().toBuffer())
    if (Object.keys(over).length > 0) await connectTestDb().update(files).set(over).where(eq(files.id, id))
    return id
  }
  const pageOf = async (id: string) => {
    const row = await connectTestDb().query.files.findFirst({ where: eq(files.id, id) })
    if (!row) throw new Error("page gone")
    return row
  }
  const find = async () => findCutHeaders(await pagesInUse({ noteSetIds: [set] }))
  const ids = (pages: { id: string }[]) => pages.map((p) => p.id)

  const run = async (...flags: string[]) => {
    const out: string[] = []
    const io = { log: (line = "") => out.push(line), error: (line: string) => out.push(line), env: {} }
    await restoreCutHeadersCommand.build(io).parseAsync(flags, { from: "user" })
    return out.join("\n")
  }

  it("finds the page that lost its header, and writes nothing", async () => {
    const cut = await seedPage(1)
    await seedPage(2)
    const before = await pageOf(cut)

    const found = await find()
    expect(ids(found.cut)).toEqual([cut])
    expect(found).toMatchObject({ checked: 2, changed: [], failed: [] })
    expect(await pageOf(cut)).toEqual(before)
  })

  it("stores the whole page and keeps what people set", async () => {
    const approved = new Date("2026-12-20T10:00:00Z")
    const cut = await seedPage(1, {
      pageApprovedAt: approved,
      pageApprovedBy: "member",
      assignedInstrument: { name: "flute", voice: 1 },
      assignedInstrumentSource: "manual",
    })
    const { restored, queued } = await restoreCutHeaders((await find()).cut)
    expect(ids(restored)).toEqual([cut])
    expect(queued).toBe(0)

    const page = await pageOf(cut)
    expect(page).toMatchObject({
      status: "done",
      pageApprovedAt: approved,
      pageApprovedBy: "member",
      assignedInstrument: { name: "flute", voice: 1 },
      assignedInstrumentSource: "manual",
      cleanedBlobUrl: `new/cleaned/${cut}`,
      rawBlobUrl: `new/raw/${cut}`,
      previewBlobUrl: `new/preview/${cut}`,
      displayBlobUrl: `new/display/${cut}`,
      cleanAnalysis: { orientation: 0, imageType: "sheet", rehearsalMarks: ["A"], pageOrder: { manual: true } },
    })
    // The stored image starts above the header now: the crop leaves 25 rows of paper.
    const { data, info } = await sharp(await read(cut, "cleaned")).grayscale().raw().toBuffer({ resolveWithObject: true })
    const firstInk = Math.floor(data.findIndex((v) => v < 200) / info.width)
    expect(firstInk).toBe(HEADER.top - (page.cleanAnalysis as { crop: { top: number } }).crop.top)

    // The next analysis reads the page again, and a second run finds nothing.
    expect(page.imageEditedAt).not.toBeNull()
    expect((await find()).cut).toEqual([])
    expect(await requeueEditedPages(set)).toBe(1)
    expect((await pageOf(cut)).pageApprovedAt).toEqual(approved)
  })

  it("queues an unsorted page to be read at once, from the whole image", async () => {
    await connectTestDb().insert(ingestBatches).values({
      id: "batch",
      orgId: "org",
      channel: "sftp",
      status: "grouped",
      stagingNoteSetId: set,
      quietAt: new Date(),
      unsortedPages: 1,
    })
    const cut = await seedPage(1)
    await connectTestDb().update(stageRuns).set({ status: "done" }).where(eq(stageRuns.fileId, cut))
    expect(await restoreCutHeaders((await find()).cut)).toMatchObject({ queued: 1, left: [], failed: [] })
    expect(await pageOf(cut)).toMatchObject({ status: "pending", rerunMode: null, claimedAt: null })
    const runs = await connectTestDb().select().from(stageRuns).where(eq(stageRuns.fileId, cut))
    expect(runs.filter((run) => run.status === "pending").map((run) => run.stage)).toEqual(["extract"])
  })

  it("leaves a page alone whose image was changed after the crop", async () => {
    const edited = await seedPage(1, {}, { ...OLD_CROP, height: 700 })
    const found = await find()
    expect(found.cut).toEqual([])
    expect(ids(found.changed)).toEqual([edited])
  })

  it("passes over versions, ignored pages and pages with no source", async () => {
    const shown = await seedPage(2)
    await seedPage(1, { duplicateOfId: shown })
    await seedPage(1, { ignoredAt: new Date() })
    await seedPage(1, { sourceId: null })
    expect(ids(await pagesInUse({ noteSetIds: [set] }))).toEqual([shown])
  })

  it("writes nothing to a page that changed after the check, or a set being uploaded", async () => {
    const touched = await seedPage(1)
    const { cut } = await find()
    await connectTestDb().update(files).set({ updatedAt: new Date(Date.now() + 1000) }).where(eq(files.id, touched))
    expect((await restoreCutHeaders(cut)).left).toEqual([{ id: touched, reason: "image changed since" }])

    await connectTestDb().update(noteSets).set({ externalIngestStatus: "running" }).where(eq(noteSets.id, set))
    expect((await restoreCutHeaders((await find()).cut)).left).toEqual([{ id: touched, reason: "set is being uploaded" }])
    expect((await pageOf(touched)).cleanedBlobUrl).toBe("old")
  })

  it("reports a source it can not read, and goes on with the others", async () => {
    const gone = await seedPage(1, { sourceId: "gone" })
    const cut = await seedPage(1)
    const found = await find()
    expect(ids(found.cut)).toEqual([cut])
    expect(found.failed).toEqual([{ id: gone, reason: "no source blob" }])
  })

  it("the command lists the sets and writes only with --execute", async () => {
    const cut = await seedPage(1)
    expect(await run("--set", set)).toContain(`1  Loch Lomond (${set})`)
    expect((await pageOf(cut)).imageEditedAt).toBeNull()
    expect(await run("--set", set, "--execute")).toMatch(/restored +1/)
    expect((await pageOf(cut)).imageEditedAt).not.toBeNull()
  })

  it("takes a named page that was read again, whose crop no longer tells", async () => {
    // The new crop is measured in the cut image, so it starts at its top.
    const readAgain = { left: 10, top: 0, width: 780, height: 900 }
    const cut = await seedPage(1, { cleanAnalysis: { orientation: 0, skewDeg: 0, crop: readAgain } })
    const other = await seedPage(2)
    expect((await find()).cut).toEqual([])

    expect(await run("--page", cut, "--execute")).toMatch(/restored +1/)
    expect((await pageOf(cut)).cleanAnalysis).toMatchObject({ crop: { top: 25 } })
    expect((await pageOf(other)).imageEditedAt).toBeNull()
    await expect(run("--page", "nobody")).rejects.toThrow("not in use")
    await expect(run("--page", cut, "--set", set)).rejects.toThrow("not both")
  })
})
