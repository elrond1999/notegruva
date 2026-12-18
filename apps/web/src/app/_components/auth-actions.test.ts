import { afterEach, expect, it, vi } from "vitest"
import { signOutAction } from "./auth-actions"

const auth = vi.hoisted(() => ({
  hosted: vi.fn(), revoke: vi.fn(), clear: vi.fn(), redirect: vi.fn(),
}))
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth: async () => ({ sessionId: "current" }),
  getWorkOS: () => ({ userManagement: { revokeSession: auth.revoke } }),
  signOut: auth.hosted,
}))
vi.mock("next/headers", () => ({ cookies: async () => ({ delete: auth.clear }) }))
vi.mock("next/navigation", () => ({ redirect: auth.redirect }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it("revokes the staging session and clears the configured cookie before returning home", async () => {
  vi.stubEnv("FLY_APP_NAME", "notegruva-elrond1999")
  vi.stubEnv("WORKOS_COOKIE_NAME", "test-session")
  await signOutAction()
  expect(auth.revoke).toHaveBeenCalledWith({ sessionId: "current" })
  expect(auth.clear).toHaveBeenCalledWith("test-session")
  expect(auth.redirect).toHaveBeenCalledWith("/")
  expect(auth.hosted).not.toHaveBeenCalled()
})

it("uses AuthKit in other deployments", async () => {
  vi.stubEnv("FLY_APP_NAME", "other")
  await signOutAction()
  expect(auth.hosted).toHaveBeenCalledOnce()
  expect(auth.revoke).not.toHaveBeenCalled()
})

it("falls back to hosted logout when revocation fails", async () => {
  vi.stubEnv("FLY_APP_NAME", "notegruva-elrond1999")
  auth.revoke.mockRejectedValueOnce(new Error("expired"))
  await signOutAction()
  expect(auth.hosted).toHaveBeenCalledOnce()
  expect(auth.redirect).not.toHaveBeenCalled()
})
