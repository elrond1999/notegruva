import { expect, it, vi } from "vitest"
import { runRole } from "./staging-browser.js"
import { origin } from "./staging-check.js"
const mocks = vi.hoisted(() => ({
  login: vi.fn(), revoke: vi.fn(), launch: vi.fn(),
}))
vi.mock("@workos-inc/node", () => ({
  WorkOS: class {
    userManagement = { authenticateWithPassword: mocks.login, revokeSession: mocks.revoke }
  },
}))
vi.mock("playwright", () => ({ chromium: { launch: mocks.launch } }))

it.each(["admin", "member"] as const)("checks %s permissions and revokes even on error", async (role) => {
  const claims = Buffer.from(JSON.stringify({ sid: "session", org_id: "org", role })).toString("base64url")
  const account = { user: "test" }
  vi.stubEnv("STAGING_QA_ACCOUNTS", JSON.stringify({ org: "org", client: "qa", [role]: account }))
  for (const key of ["WORKOS_CLIENT_ID", "WORKOS_API_KEY", "WORKOS_COOKIE_PASSWORD"]) vi.stubEnv(key, "qa")
  const auth = { user: { id: "test", emailVerified: true }, accessToken: "a." + claims + ".b", sealedSession: "hidden" }
  mocks.login.mockResolvedValue(auth)
  let current = ""
  const page = {
    getByRole: () => ({ waitFor: vi.fn() }), waitForFunction: vi.fn(),
    on: vi.fn(), goto: async (url: string) => { current = url; return { ok: () => true, status: () => 200 } },
    url: () => current, getByText: () => ({ count: () => 0 }),
  }
  let adminStatus = role === "member" ? 403 : 200
  const context = {
    route: vi.fn(), addCookies: vi.fn(), newPage: async () => page,
    request: { get: async (url: string) => ({
      status: () => url === origin + "/api/dev/pipeline" ? adminStatus : 200,
      headers: () => ({ "content-type": "application/json" }),
    }) },
  }
  const close = vi.fn()
  mocks.launch.mockResolvedValue({ newContext: async () => context, close })
  try {
    const report = await runRole(role)
    expect(report.ok).toBe(true)
    expect(page.waitForFunction).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(report)).not.toContain("hidden")
    adminStatus = role === "member" ? 200 : 403
    expect((await runRole(role)).ok).toBe(false)
    mocks.login.mockResolvedValueOnce({ ...auth, user: { id: "another", emailVerified: true } })
    expect(await runRole(role)).toEqual({ ok: false, phase: "identity" })
    expect(close).toHaveBeenCalledTimes(2)
    expect(mocks.revoke).toHaveBeenCalledTimes(3)
  } finally { vi.unstubAllEnvs(); vi.clearAllMocks() }
})
