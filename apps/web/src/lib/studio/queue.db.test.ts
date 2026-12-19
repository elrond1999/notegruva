import { it, describe, expect, beforeAll, afterAll, beforeEach, vi } from "vitest"
import { eq } from "drizzle-orm"
import { connectTestDb, disconnectTestDb, resetDb, hasTestDb, seedFile, seedNoteSet } from "../../test/db"
import { files, noteSets, studioVersions } from "../../db/schema"
import { planVoice, instructions } from "./reuse"
import { maxFleet } from "../ingest-fanout"
import { claimHomr, homrDemand, drain } from "./queue"
import { library } from "./library"
import { GET, POST } from "@/app/api/notestudio/read/route"
const send = vi.hoisted(() => vi.fn())
vi.mock("@notegruva/vlm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@notegruva/vlm")>()),
  aiAllowed: () => true,
  createOpenAiVlmProvider: () => ({ transcribe: send }),
}))
vi.mock("@/lib/auth", () => ({
  getOrgId: async () => "test-org",
  getOrgIdOrNull: () => "test-org",
  directorGuard: async () => null,
  isDirector: async () => true,
}))
vi.mock("@/lib/org-features", () => ({
  orgHasFeature: async () => true,
  withOrgFeature: (_org: string, _flag: string, fn: () => unknown) => fn(),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@workos-inc/authkit-nextjs", () => ({ withAuth: async () => ({}) }))
const images = vi.hoisted(() => new Map<string, string>())
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({ read: async (id: string) => Buffer.from(images.get(id) ?? "image") }),
}))
describe.skipIf(!hasTestDb)("studio library", () => {
  beforeAll(() => {
    connectTestDb()
    vi.stubEnv("NOTESTUDIO_ENABLED", "true")
    vi.stubEnv("APP_URL", "https://example.org")
    vi.stubEnv("FLY_APP_NAME", "notegruva-elrond1999")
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
  it("renames the set without ordering a reading and respects the sync lock", async () => {
    const db = connectTestDb()
    const set = await seedNoteSet({ title: "Old" })
    const rename = (title: string) =>
      POST(
        new Request("https://example.org", {
          method: "POST",
          headers: {
            origin: "https://example.org",
            "X-Notegruva-Reader": "studio",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ set, action: "rename", title }),
        }),
      )
    expect((await rename("  ")).status).toBe(400)
    expect((await rename(" New ")).status).toBe(200)
    expect((await library(set, "test-org", true))?.title).toBe("New")
    await db.update(noteSets).set({ externalIngestStatus: "queued" }).where(eq(noteSets.id, set))
    expect((await rename("Locked")).status).toBe(423)
    expect((await library(set, "test-org", true))?.title).toBe("New")
    expect(send).not.toHaveBeenCalled()
  })

  it("splits one set across workers and leaves private volumes and paid jobs on web", async () => {
    vi.stubEnv("TIGRIS_BLOB_BUCKET", "")
    const db = connectTestDb()
    const setId = await seedNoteSet({ storageMode: "remote" })
    const local = await seedNoteSet({ storageMode: "local" })
    const job = { setId, source: "homr", status: "queued", name: "Test", pages: ["page"] }
    const ids = ["a", "b", "c", "d"]
    await db
      .insert(studioVersions)
      .values([
        { ...job, id: "paid", voice: "paid", source: "openai" },
        { ...job, id: "disk", voice: "disk", setId: local },
        ...ids.map((id) => ({ ...job, id, voice: id })),
      ])
    expect((await homrDemand()).target).toBe(Math.min(maxFleet(), 4))
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimHomr()))
    expect(claims.flatMap((row) => (row ? [row.version.id] : [])).sort()).toEqual(ids)
    expect((await homrDemand()).target).toBe(0)
    vi.stubEnv("TIGRIS_BLOB_BUCKET", "shared")
    expect((await homrDemand()).target).toBe(Math.min(maxFleet(), 5))
    expect((await claimHomr())?.version.id).toBe("disk")
    expect(await claimHomr()).toBeNull()
    expect(send).not.toHaveBeenCalled()
    vi.stubEnv("TIGRIS_BLOB_BUCKET", "")
  })
  it("binds hybrid confirmation to the exact Homr parent and preserves the approved original", async () => {
    const db = connectTestDb(),
      set = await seedNoteSet()
    const page = await seedFile({ noteSetId: set, status: "done", cleanedBlobUrl: "test" })
    await db
      .update(files)
      .set({ pageCategory: "instrument", assignedInstrument: { name: "cornet", key: "Bb", voice: 1 } })
      .where(eq(files.id, page))
    const voice = (await library(set, "test-org", true))!.voices[0]
    const xml =
      '<score-partwise><part-list><score-part id="P1"><part-name>Test</part-name></score-part></part-list><part id="P1"><measure number="1"><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>'
    for (const id of ["first", "second"])
      await db
        .insert(studioVersions)
        .values({
          id,
          xml,
          setId: set,
          voice: voice.id,
          name: voice.name,
          source: "homr",
          pages: [page],
          approved: id === "first",
        })
    const token = crypto.randomUUID()
    const post = (parent: string, quote?: string) =>
      POST(
        new Request("https://example.org", {
          method: "POST",
          headers: {
            origin: "https://example.org",
            "X-Notegruva-Reader": "studio",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            set,
            source: "hybrid",
            action: quote ? "order" : "quote",
            confirmed: !!quote,
            token,
            quote,
            selection: [{ ...voice, parent }],
          }),
        }),
      )
    expect((await post("foreign")).status).toBe(409)
    const { quote } = await (await post("first")).json()
    expect((await post("second", quote)).status).toBe(409)
    expect(send).not.toHaveBeenCalled()
    send.mockResolvedValue({ text: '{"marks":[[1,1,"dynamic","ff"]]}' })
    expect((await post("first", quote)).status).toBe(202)
    await vi.waitFor(
      async () => {
        const rows = await db.select().from(studioVersions)
        expect(rows.find((r) => r.id === "first")).toMatchObject({ xml, approved: true })
        const draft = rows.find((r) => r.source === "hybrid")
        expect(draft).toMatchObject({ approved: false, status: "ready" })
        expect(draft?.xml).toContain("<ff/>")
      },
      { timeout: 6000 },
    )
    expect(send).toHaveBeenCalledOnce()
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
    const request = { source: "openai", token: crypto.randomUUID(), selection: [voice] }
    const preview = await post({ ...request, action: "quote" })
    const { summary, quote } = await preview.json()
    expect(summary).toEqual([{ id: voice.id, reused: 1, complete: true }])
    expect((await post({ ...request, action: "order", confirmed: true, quote })).status).toBe(200)
    expect(send).toHaveBeenCalledOnce()
    expect((await planVoice("different-set", "local", voice, false)).complete).toBe(false)
    expect((await planVoice(set, "local", voice, true)).plan[0].reuse).toBeUndefined()
    images.set(page, "edited")
    expect((await post({ ...request, action: "order", confirmed: true, quote })).status).toBe(409)
    images.clear()
    expect((await planVoice(set, "local", voice, false, 62)).plan[0].reuse).toBeUndefined()
    expect(instructions(voice, 62)).toContain("62 written measures")
    expect((await post({ action: "approve", id: "job" })).status).toBe(200)
    expect((await post({ action: "save", items: [{ voice: voice.id, name: voice.name, xml }] })).status).toBe(
      200,
    )
    expect((await post({ action: "suggest", parent: "other", xml })).status).toBe(404)
    expect((await post({ action: "suggest", parent: "job", xml })).status).toBe(200)
    const saved = await library(set, "test-org", false)
    expect(saved!.versions).toHaveLength(3)
    expect(saved!.versions.find((r) => r.approved)?.id).toBe("job")
    const correction = {
      voice: voice.id,
      parent: "job",
      approved: "job",
      xml: xml.replace("<chromatic>-2", "<chromatic>-3"),
    }
    const correct = (items: object[]) => post({ action: "correct", items })
    expect((await correct([correction, correction])).status).toBe(400)
    expect((await correct([{ ...correction, parent: "other" }])).status).toBe(409)
    const outcome = await correct([correction])
    expect(outcome.status).toBe(200)
    const { ids } = await outcome.json()
    expect((await correct([correction])).status).toBe(409)
    const after = await library(set, "test-org", true)
    expect(after!.versions.filter((v) => v.approved).map((v) => v.id)).toEqual(ids)
    const read = (id: string) =>
      GET(new Request("https://example.org/?set=" + set + "&version=" + id)).then((res) => res.text())
    expect(await read(ids[0])).toContain("<chromatic>-3")
    expect(await read("job")).toBe(xml)
    await db.insert(studioVersions).values({ ...job, id: "failed" })
    send.mockRejectedValueOnce(Error("unavailable"))
    await drain()
    await drain()
    expect(send).toHaveBeenCalledTimes(2)
    await db.delete(files).where(eq(files.noteSetId, set))
    await db.delete(noteSets).where(eq(noteSets.id, set))
    expect(await db.select().from(studioVersions)).toHaveLength(0)
  })

  it("reuses individual pages, never pays for a lost hit, and keeps the true number of measures", async () => {
    const db = connectTestDb(),
      set = await seedNoteSet()
    for (let i = 0; i < 2; i++) {
      const page = await seedFile({ noteSetId: set, status: "done", cleanedBlobUrl: "test" })
      await db
        .update(files)
        .set({
          pageCategory: "instrument",
          assignedInstrument: { name: "cornet", key: "Bb", voice: 1 },
          sortOrder: i,
        })
        .where(eq(files.id, page))
    }
    const voice = (await library(set, "test-org", true))!.voices[0]
    expect(voice.pages).toHaveLength(2)
    const job = {
      setId: set,
      name: voice.name,
      source: "openai",
      status: "queued",
      voice: voice.id,
      pages: voice.pages,
    }
    send.mockResolvedValue({
      text: JSON.stringify({ beats: 4, beatType: 4, clef: "G", fifths: 0, bars: ["C4:16"], uncertain: [] }),
    })
    await db.insert(studioVersions).values({ ...job, id: "initial" })
    await drain()
    expect(send).toHaveBeenCalledTimes(2)
    images.set(voice.pages[1], "edited")
    const { plan } = await planVoice(set, "local", voice, false)
    expect(plan.map((p) => p.reuse)).toEqual(["initial", undefined])
    await db.insert(studioVersions).values({ ...job, id: "mixed", details: plan })
    await drain()
    expect(send).toHaveBeenCalledTimes(3)
    expect((await planVoice(set, "local", voice, false)).complete).toBe(true)
    await db.insert(studioVersions).values({ ...job, id: "lost", details: plan })
    await db.delete(studioVersions).where(eq(studioVersions.id, "initial"))
    await drain()
    expect(send).toHaveBeenCalledTimes(3)
    const check = await planVoice(set, "local", voice, false, 3)
    await db.insert(studioVersions).values({ ...job, id: "check", details: check.plan })
    await drain()
    const result = (await library(set, "test-org", true))!.versions
    expect(result.find((r) => r.id === "check")).toMatchObject({
      approved: false,
      bars: 2,
      target: 3,
      status: "ready",
    })
    expect(result.find((r) => r.id === "lost")?.status).toBe("failed")
    expect(send.mock.calls.at(-1)?.[0].prompt).toContain("3 written measures across ALL pages")
    const pages = [voice.pages[1]]
    const single = await planVoice(set, "local", { ...voice, pages }, true)
    send.mockClear()
    await db
      .insert(studioVersions)
      .values({ ...job, id: "subset", pages, details: { assigned: voice.pages, plan: single.plan } })
    await drain()
    expect(send).toHaveBeenCalledOnce()
    const selected = (await library(set, "test-org", true))!.versions.find((r) => r.id === "subset")
    expect(selected).toMatchObject({ status: "ready", pages, bars: 1 })
  })
})
