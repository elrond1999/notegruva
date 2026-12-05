import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { hasTestDb, connectTestDb, disconnectTestDb, resetDb, seedNoteSet, seedFile } from "../test/db.js"

// requireNoteSetOrgId/requireFileOrg derive the caller's org from the WorkOS
// session via getOrgId. Mock it so each test can act "as" a chosen org.
const getOrgId = vi.fn<() => Promise<string>>()
vi.mock("@/lib/auth", () => ({ getOrgId }))

const {
  requireNoteSetOrgId,
  requireFileOrg,
  requireEditableNoteSet,
  requireEditableFile,
  requireEditableNoteSetOrResponse,
  assertNotSyncLocked,
  NoteSetNotFoundError,
  NoteSetLockedError,
} = await import("./note-set-access.js")

describe.skipIf(!hasTestDb)("note-set-access org isolation", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    getOrgId.mockReset()
    await resetDb()
  })

  it("requireNoteSetOrgId returns the org for an in-org note set", async () => {
    const id = await seedNoteSet({ orgId: "org-a" })
    getOrgId.mockResolvedValue("org-a")
    await expect(requireNoteSetOrgId(id)).resolves.toBe("org-a")
  })

  it("requireNoteSetOrgId rejects a note set from another org", async () => {
    const id = await seedNoteSet({ orgId: "org-a" })
    getOrgId.mockResolvedValue("org-b")
    await expect(requireNoteSetOrgId(id)).rejects.toBeInstanceOf(NoteSetNotFoundError)
  })

  it("requireNoteSetOrgId rejects an unknown id", async () => {
    getOrgId.mockResolvedValue("org-a")
    await expect(requireNoteSetOrgId("does-not-exist")).rejects.toBeInstanceOf(NoteSetNotFoundError)
  })

  it("requireFileOrg resolves a file to its parent note set's org", async () => {
    const noteSetId = await seedNoteSet({ orgId: "org-a" })
    const fileId = await seedFile({ noteSetId })
    getOrgId.mockResolvedValue("org-a")
    await expect(requireFileOrg(fileId)).resolves.toEqual({ orgId: "org-a", noteSetId })
  })

  it("requireFileOrg rejects a file whose note set is in another org", async () => {
    const noteSetId = await seedNoteSet({ orgId: "org-a" })
    const fileId = await seedFile({ noteSetId })
    getOrgId.mockResolvedValue("org-b")
    await expect(requireFileOrg(fileId)).rejects.toBeInstanceOf(NoteSetNotFoundError)
  })
})

describe.skipIf(!hasTestDb)("note-set-access: a set the Styreportalen sync holds", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    getOrgId.mockReset()
    getOrgId.mockResolvedValue("org-a")
    await resetDb()
  })

  it("lets a set be changed when it is not in the queue", async () => {
    for (const status of ["idle", "done", "failed"] as const) {
      const id = await seedNoteSet({ orgId: "org-a", externalIngestStatus: status })
      const fileId = await seedFile({ noteSetId: id })
      await expect(requireEditableNoteSet(id)).resolves.toBe("org-a")
      await expect(requireEditableFile(fileId)).resolves.toEqual({ orgId: "org-a", noteSetId: id })
      await expect(assertNotSyncLocked("org-a", [id])).resolves.toBeUndefined()
    }
  })

  it("refuses changes while the set waits in the queue or uploads", async () => {
    for (const status of ["queued", "running"] as const) {
      const id = await seedNoteSet({ orgId: "org-a", externalIngestStatus: status })
      const fileId = await seedFile({ noteSetId: id })
      await expect(requireEditableNoteSet(id)).rejects.toBeInstanceOf(NoteSetLockedError)
      await expect(requireEditableFile(fileId)).rejects.toBeInstanceOf(NoteSetLockedError)
      await expect(assertNotSyncLocked("org-a", [id])).rejects.toBeInstanceOf(NoteSetLockedError)
      // Reads still work: the page can show the set while it uploads.
      await expect(requireNoteSetOrgId(id)).resolves.toBe("org-a")
    }
  })

  it("answers 409 to a route that would change an uploading set", async () => {
    const id = await seedNoteSet({ orgId: "org-a", externalIngestStatus: "running" })
    const res = await requireEditableNoteSetOrResponse(id)
    expect(res).toBeInstanceOf(Response)
    expect((res as Response).status).toBe(409)
  })

  it("still hides a set of another org as not found", async () => {
    const id = await seedNoteSet({ orgId: "org-b", externalIngestStatus: "running" })
    await expect(requireEditableNoteSet(id)).rejects.toBeInstanceOf(NoteSetNotFoundError)
  })
})
