import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { POST } from "./route"
import { transcript } from "./transcript"

const f = vi.hoisted(() => ({ director: vi.fn(), allowed: vi.fn(), rows: vi.fn(), read: vi.fn(), send: vi.fn() }))
vi.mock("@/lib/auth", () => ({ directorGuard: f.director, getOrgId: () => "org" }))
vi.mock("@/lib/org-features", () => ({
  withOrgFeature: (_id: string, key: string, call: () => unknown) => {
    expect(key).toBe("ai")
    return call()
  },
}))
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ innerJoin: () => ({ where: f.rows }) }) }) } }))
vi.mock("@/lib/storage", () => ({ getStorage: () => ({ read: f.read }) }))
vi.mock("@notegruva/vlm", () => ({
  aiAllowed: f.allowed,
  createOpenAiVlmProvider: () => ({ transcribe: f.send }),
}))
const example = { fifths: -1, beats: 4, beatType: 4, clef: "G", bars: ["Bb4:6 A4:2 R:8"], uncertain: [1] }
function order(confirmed = true, origin = "https://example.org") {
  return POST(
    new Request("https://example.org/api/notestudio/read", {
      method: "POST",
      headers: { origin, "X-Notegruva-Reader": "paid", "Content-Type": "application/json" },
      body: JSON.stringify({ id: "page", confirmed }),
    }),
  )
}
beforeEach(() => {
  vi.stubEnv("APP_URL", "https://example.org")
  vi.stubEnv("NOTESTUDIO_ENABLED", "true")
  vi.stubEnv("OPENAI_API_KEY", "mock")
  f.director.mockResolvedValue(null)
  f.allowed.mockReturnValue(true)
  f.rows.mockResolvedValue([{ id: "page", mode: "local" }])
  f.read.mockResolvedValue(Buffer.from("test"))
  f.send.mockResolvedValue({ text: JSON.stringify(example) })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})
it("requires same origin, confirmation, admin, org opt-in and a matching page", async () => {
  expect((await order(true, "https://elsewhere.example")).status).toBe(403)
  expect((await order(false)).status).toBe(400)
  f.director.mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect((await order()).status).toBe(403)
  f.allowed.mockReturnValueOnce(false)
  expect((await order()).status).toBe(403)
  f.rows.mockResolvedValueOnce([])
  expect((await order()).status).toBe(404)
  vi.stubEnv("NOTESTUDIO_ENABLED", "false")
  expect((await order()).status).toBe(404)
  expect(f.send).not.toHaveBeenCalled()
  expect(f.read).not.toHaveBeenCalled()
})
it("reads one cleaned image and returns editable MusicXML", async () => {
  const response = await order()
  expect(f.read).toHaveBeenCalledWith("page", "cleaned")
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(response.headers.get("cache-control")).toContain("no-store")
  const xml = await response.text()
  for (const tag of ["<alter>-1</alter>", "<dot/>", "<rest/>", "<words>?</words>"]) expect(xml).toContain(tag)
})
it("never retries or renders markup from the model", async () => {
  f.send.mockResolvedValueOnce({ text: JSON.stringify({ ...example, bars: ["<script/>"] }) })
  expect((await order()).status).toBe(502)
  expect(f.send).toHaveBeenCalledTimes(1)
})
it("supports simultaneous drum strikes", () => {
  expect(transcript(JSON.stringify({ ...example, clef: "P", bars: ["X:16"] }))).toContain("<chord/><unpitched>")
})
