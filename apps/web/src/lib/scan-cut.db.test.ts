import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import sharp from "sharp"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { files, ingestBatchDocuments, ingestBatches } from "../db/schema.js"

const sendMail = vi.fn(async () => undefined)
vi.mock("@/lib/mail", async (original) => ({
  ...(await original<typeof import("@/lib/mail")>()),
  sendMail,
}))

const { checkScanCut, composeScanCutEmail, maybeWarnScanCut } = await import("./scan-cut.js")
const { countBatchScanCut } = await import("./scan-cut-counts.js")
const { createId } = await import("./ids.js")

const deps = { listMembers: async () => ["a@korps.no"], orgName: async () => "Korpset" }

/** The longer side of a Letter frame. */
const LETTER_MM = 279.4

/** A page cut like the Letter scans: black up to 47 rows from the frame's bottom. */
const cutPage = () =>
  sharp({ create: { width: 3400, height: 4400, channels: 3, background: "#ffffff" } })
    .composite([
      {
        input: { create: { width: 2800, height: 300, channels: 3, background: "#000000" } },
        left: 300,
        top: 4400 - 47 - 300,
      },
    ])
    .png()
    .toBuffer()
const wholePage = () =>
  sharp({ create: { width: 3400, height: 4400, channels: 3, background: "#ffffff" } })
    .composite([
      { input: { create: { width: 2800, height: 300, channels: 3, background: "#000000" } }, left: 300, top: 1000 },
    ])
    .png()
    .toBuffer()

describe("composeScanCutEmail", () => {
  it("escapes the file name in the html and keeps it readable in the text", () => {
    const name = `<a href="https://evil.example">Logg inn</a>.pdf`
    const { html, text } = composeScanCutEmail(name, "https://app.notegruva.no", "Korpset")
    expect(html).not.toContain("<a href=\"https://evil.example\"")
    expect(html).toContain("&lt;a href=")
    expect(text).toContain(name)
  })
})

describe.skipIf(!hasTestDb)("the scan check (DB integration)", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    sendMail.mockClear()
  })

  async function seedBatch(pageCount: number) {
    const db = connectTestDb()
    const batchId = createId()
    const documentId = createId()
    const stagingId = await seedNoteSet({ orgId: "org", title: "Skanning fra skriveren", ingestBatchId: batchId })
    await db.insert(ingestBatches).values({
      id: batchId,
      orgId: "org",
      channel: "sftp",
      status: "open",
      quietAt: new Date(),
      stagingNoteSetId: stagingId,
    })
    await db.insert(ingestBatchDocuments).values({
      id: documentId,
      batchId,
      name: "scan.pdf",
      size: 100,
      sortStart: 1,
    })
    const fileIds: string[] = []
    for (let i = 0; i < pageCount; i++) {
      const id = await seedFile({ noteSetId: stagingId, status: "processing", sortOrder: i + 1 })
      await db
        .update(files)
        .set({ batchDocumentId: documentId, originalExpiresAt: new Date(Date.now() + 1000 * 60) })
        .where(eq(files.id, id))
      fileIds.push(id)
    }
    return { batchId, fileIds }
  }

  it("remembers the cut on the page", async () => {
    const { fileIds } = await seedBatch(1)
    await checkScanCut(fileIds[0], await cutPage(), LETTER_MM)
    const row = await connectTestDb().query.files.findFirst({ where: eq(files.id, fileIds[0]) })
    expect(row?.scanCut).toMatchObject({ edge: "bottom" })
  })

  it("leaves a whole page alone", async () => {
    const { fileIds } = await seedBatch(1)
    expect(await checkScanCut(fileIds[0], await wholePage(), LETTER_MM)).toBeNull()
    const row = await connectTestDb().query.files.findFirst({ where: eq(files.id, fileIds[0]) })
    expect(row?.scanCut).toBeNull()
    expect(sendMail).not.toHaveBeenCalled()
  })

  it("mails on the third cut page, and only once", async () => {
    const { batchId, fileIds } = await seedBatch(5)
    const image = await cutPage()
    await checkScanCut(fileIds[0], image, LETTER_MM, deps)
    await checkScanCut(fileIds[1], image, LETTER_MM, deps)
    expect(sendMail).not.toHaveBeenCalled()

    await checkScanCut(fileIds[2], image, LETTER_MM, deps)
    expect(sendMail).toHaveBeenCalledTimes(2) // the member and hei@notegruva.no
    const recipients = sendMail.mock.calls.map((call) => (call as unknown as [{ to: string }])[0].to)
    expect(recipients).toEqual(["a@korps.no", "hei@notegruva.no"])

    await checkScanCut(fileIds[3], image, LETTER_MM, deps)
    expect(sendMail).toHaveBeenCalledTimes(2)
    expect(await countBatchScanCut(batchId)).toBe(4)
  })

  it("sends one email when two workers finish together", async () => {
    const { fileIds } = await seedBatch(4)
    const db = connectTestDb()
    for (const id of fileIds) await db.update(files).set({ scanCut: { edge: "bottom", gap: 0.01 } }).where(eq(files.id, id))
    await Promise.all(fileIds.map((id) => maybeWarnScanCut(id, deps)))
    expect(sendMail).toHaveBeenCalledTimes(2)
  })

  it("never lets a broken image fail the page", async () => {
    const { fileIds } = await seedBatch(1)
    await expect(checkScanCut(fileIds[0], Buffer.from("not an image"), LETTER_MM)).resolves.toBeNull()
  })
})
