import { it, describe, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { connectTestDb, disconnectTestDb, resetDb, hasTestDb, seedFile, seedNoteSet } from "../../test/db"
import { files, noteSets, studioVersions } from "../../db/schema"
import { drain } from "./queue"
import { library } from "./library"
import { GET, POST } from "@/app/api/notestudio/read/route"
const send = vi.hoisted(() => vi.fn())
vi.mock("@notegruva/vlm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@notegruva/vlm")>()),
  aiAllowed: () => true,
  createOpenAiVlmProvider: () => ({ transcribe: send }),
}))
vi.mock("@/lib/auth", () => ({
  getOrgIdOrNull: () => "test-org",
  directorGuard: async () => null,
  isDirector: async () => true,
}))
vi.mock("@/lib/org-features", () => ({
  orgHasFeature: async () => true,
  withOrgFeature: (_org: string, _flag: string, fn: () => unknown) => fn(),
}))
vi.mock("@/lib/storage", () => ({ getStorage: () => ({ read: async () => Buffer.from("image") }) }))
describe.skipIf(!hasTestDb)("studio library", () => {
  beforeAll(() => {
    connectTestDb()
    vi.stubEnv("NOTESTUDIO_ENABLED", "true")
    vi.stubEnv("APP_URL", "https://example.org")
    vi.stubEnv("OPENAI_API_KEY", "fake")
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await resetDb()
    send.mockReset()
  })
  it("scopes versions, claims once, persists, approves and cascades", async () => {
    const db = connectTestDb(),
      set = await seedNoteSet()
    const page = await seedFile({ noteSetId: set, status: "done", cleanedBlobUrl: "test" })
    await db
      .update(files)
      .set({ pageCategory: "instrument", assignedInstrument: { name: "cornet", key: "Bb", voice: 1 } })
      .where(eq(files.id, page))
    expect(await library(set, "other", true)).toBeNull()
    const data = await library(set, "test-org", true)
    const voice = data!.voices[0]
    expect(voice.pages).toEqual([page])
    const job = {
      setId: set,
      id: "job",
      name: voice.name,
      source: "openai",
      status: "queued",
      voice: voice.id,
      pages: voice.pages,
    }
    await db.insert(studioVersions).values(job)
    await expect(db.insert(studioVersions).values({ ...job, id: "duplicate" })).rejects.toThrow()
    send.mockResolvedValue({
      text: JSON.stringify({ beats: 4, beatType: 4, clef: "G", fifths: 0, bars: ["C4:16"], uncertain: [] }),
    })
    await Promise.all([drain(), drain()])
    expect(send).toHaveBeenCalledOnce()
    const res = await GET(new Request("https://example.org/?set=" + set + "&version=job"))
    expect(res.headers.get("cache-control")).toContain("no-store")
    const xml = await res.text()
    expect(xml).toContain("<chromatic>-2</chromatic>")
    const post = (body: object) =>
      POST(
        new Request("https://example.org", {
          method: "POST",
          headers: {
            origin: "https://example.org",
            "X-Notegruva-Reader": "studio",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ set, ...body }),
        }),
      )
    expect((await post({ action: "approve", id: "job" })).status).toBe(200)
    expect((await post({ action: "save", items: [{ voice: voice.id, name: voice.name, xml }] })).status).toBe(200)
    expect((await post({ action: "suggest", parent: "other", xml })).status).toBe(404)
    expect((await post({ action: "suggest", parent: "job", xml })).status).toBe(200)
    const saved = await library(set, "test-org", false)
    expect(saved!.versions).toHaveLength(3)
    expect(saved!.versions.find((r) => r.approved)?.id).toBe("job")
    await db.insert(studioVersions).values({ ...job, id: "failed" })
    send.mockRejectedValueOnce(Error("unavailable"))
    await drain()
    await drain()
    expect(send).toHaveBeenCalledTimes(2)
    await db.delete(files).where(eq(files.noteSetId, set))
    await db.delete(noteSets).where(eq(noteSets.id, set))
    expect(await db.select().from(studioVersions)).toHaveLength(0)
  })
})
