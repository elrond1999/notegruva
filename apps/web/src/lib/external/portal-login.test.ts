import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The login itself drives a real portal; these tests cover where it runs.
const launchChromium = vi.fn()
vi.mock("./launcher", () => ({ launchChromium }))
vi.mock("./fake-portal", () => ({ fakePortalEnabled: () => false, fakeLogin: vi.fn() }))
vi.mock("./saved-login", () => ({ saveLogin: vi.fn(), forgetLogin: vi.fn() }))
vi.mock("./session-store", () => ({ saveSession: vi.fn() }))

const { portalLogin, readPortalLogin } = await import("./portal-login.js")
const { POST: runRoute } = await import("../../app/api/external/login/run/route.js")

const LOGIN = { orgId: "org-a", email: "a@example.com", password: "pw", remember: true }
const ENV_KEYS = ["FLY_PROCESS_GROUP", "SYNC_URL", "INGEST_CLAIM_TOKEN"]

describe("portal login", () => {
  const saved: Record<string, string | undefined> = {}
  const fetchMock = vi.fn()

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
    launchChromium.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    vi.unstubAllGlobals()
  })

  it("reads the fields, with the org from the session", () => {
    expect(readPortalLogin({ email: " a@example.com ", password: "pw", remember: true }, "org-a")).toEqual(LOGIN)
    expect(readPortalLogin({ email: "a@example.com" }, "org-a")).toBeNull()
    expect(readPortalLogin({ email: "a@example.com", password: "pw" }, "")).toBeNull()
  })

  it("on web, passes the login on to the sync machine and returns its answer", async () => {
    process.env.FLY_PROCESS_GROUP = "web"
    process.env.SYNC_URL = "http://notegruva.flycast:8081/"
    process.env.INGEST_CLAIM_TOKEN = "secret"
    fetchMock.mockResolvedValue(Response.json({ error: "Feil passord", code: "REJECTED" }, { status: 401 }))

    const answer = await portalLogin(LOGIN)

    expect(answer).toEqual({ status: 401, body: { error: "Feil passord", code: "REJECTED" } })
    expect(fetchMock).toHaveBeenCalledWith("http://notegruva.flycast:8081/api/external/login/run", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ingest-claim-token": "secret" },
      body: JSON.stringify(LOGIN),
    })
    expect(launchChromium).not.toHaveBeenCalled()
  })

  it("on web, says so when the sync machine can't be reached", async () => {
    process.env.FLY_PROCESS_GROUP = "web"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED"))
    const answer = await portalLogin(LOGIN)
    expect(answer.status).toBe(502)
    expect(answer.body.code).toBe("FAILED")
  })

  it("on the sync machine, runs the login there", async () => {
    process.env.FLY_PROCESS_GROUP = "sync"
    process.env.SYNC_URL = "http://notegruva.flycast:8081"
    launchChromium.mockRejectedValue(new Error("no browser in this test"))
    const answer = await portalLogin(LOGIN)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(launchChromium).toHaveBeenCalledTimes(1)
    expect(answer).toMatchObject({ status: 500, body: { code: "FAILED" } })
  })

  describe("the sync machine's route", () => {
    const post = (headers: Record<string, string> = {}) =>
      runRoute(
        new Request("http://sync/api/external/login/run", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(LOGIN),
        }),
      )

    it("answers only on the sync machine, and checks the token when one is set", async () => {
      process.env.INGEST_CLAIM_TOKEN = "secret"
      process.env.FLY_PROCESS_GROUP = "web"
      expect((await post({ "x-ingest-claim-token": "secret" })).status).toBe(404)
      process.env.FLY_PROCESS_GROUP = "worker"
      expect((await post({ "x-ingest-claim-token": "secret" })).status).toBe(404)
      process.env.FLY_PROCESS_GROUP = "sync"
      expect((await post({ "x-ingest-claim-token": "wrong" })).status).toBe(403)
      expect(launchChromium).not.toHaveBeenCalled()
    })

    it("runs the login with the org from the body", async () => {
      process.env.FLY_PROCESS_GROUP = "sync"
      process.env.INGEST_CLAIM_TOKEN = "secret"
      launchChromium.mockRejectedValue(new Error("no browser in this test"))
      const res = await post({ "x-ingest-claim-token": "secret" })
      expect(res.status).toBe(500)
      expect(launchChromium).toHaveBeenCalledTimes(1)
    })
  })
})
