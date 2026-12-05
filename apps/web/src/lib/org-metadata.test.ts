import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const getOrganization = vi.fn<(orgId: string) => Promise<{ metadata: Record<string, string> }>>()
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth: vi.fn(),
  getWorkOS: () => ({ organizations: { getOrganization } }),
}))
vi.mock("@/lib/log", () => ({ logger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) }))

const { getOrgMetadata, getOrgPlan } = await import("@/lib/auth")

describe("getOrgMetadata", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    getOrganization.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it("asks WorkOS once a minute per org, and the plan reads from the same answer", async () => {
    getOrganization.mockResolvedValue({ metadata: { plan: "demo", ai: "enabled" } })
    expect(await getOrgMetadata("org_a")).toEqual({ plan: "demo", ai: "enabled" })
    expect(await getOrgPlan("org_a")).toBe("demo")
    expect(getOrganization).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(61_000)
    getOrganization.mockResolvedValue({ metadata: {} })
    expect(await getOrgMetadata("org_a")).toEqual({})
    expect(await getOrgPlan("org_a")).toBe("full")
    expect(getOrganization).toHaveBeenCalledTimes(2)
  })

  it("keeps the last answer when WorkOS fails, without asking again for a minute", async () => {
    getOrganization.mockResolvedValue({ metadata: { ai: "enabled" } })
    await getOrgMetadata("org_b")

    vi.advanceTimersByTime(61_000)
    getOrganization.mockRejectedValue(new Error("workos down"))
    expect(await getOrgMetadata("org_b")).toEqual({ ai: "enabled" })
    expect(await getOrgMetadata("org_b")).toEqual({ ai: "enabled" })
    expect(getOrganization).toHaveBeenCalledTimes(2)
  })

  it("throws when WorkOS fails and there is no earlier answer", async () => {
    getOrganization.mockRejectedValue(new Error("workos down"))
    await expect(getOrgMetadata("org_c")).rejects.toThrow("workos down")
  })
})
