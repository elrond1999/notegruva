import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const getOrganization = vi.fn<(orgId: string) => Promise<{ metadata: Record<string, string> }>>()
const listOrganizationFeatureFlags =
  vi.fn<
    (options: { organizationId: string }) => Promise<{ data: { slug: string; enabled: boolean }[] }>
  >()
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth: vi.fn(),
  getWorkOS: () => ({ organizations: { getOrganization }, featureFlags: { listOrganizationFeatureFlags } }),
}))
vi.mock("@/lib/log", () => ({ logger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) }))

const { getOrgFeatureFlags, getOrgMetadata, getOrgPlan } = await import("@/lib/auth")

describe("getOrgMetadata", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    getOrganization.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it("asks WorkOS once a minute per org, and the plan reads from the same answer", async () => {
    getOrganization.mockResolvedValue({ metadata: { plan: "demo", note: "x" } })
    expect(await getOrgMetadata("org_a")).toEqual({ plan: "demo", note: "x" })
    expect(await getOrgPlan("org_a")).toBe("demo")
    expect(getOrganization).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(61_000)
    getOrganization.mockResolvedValue({ metadata: {} })
    expect(await getOrgMetadata("org_a")).toEqual({})
    expect(await getOrgPlan("org_a")).toBe("full")
    expect(getOrganization).toHaveBeenCalledTimes(2)
  })

  it("keeps the last answer when WorkOS fails, without asking again for a minute", async () => {
    getOrganization.mockResolvedValue({ metadata: { plan: "full" } })
    await getOrgMetadata("org_b")

    vi.advanceTimersByTime(61_000)
    getOrganization.mockRejectedValue(new Error("workos down"))
    expect(await getOrgMetadata("org_b")).toEqual({ plan: "full" })
    expect(await getOrgMetadata("org_b")).toEqual({ plan: "full" })
    expect(getOrganization).toHaveBeenCalledTimes(2)
  })

  it("throws when WorkOS fails and there is no earlier answer", async () => {
    getOrganization.mockRejectedValue(new Error("workos down"))
    await expect(getOrgMetadata("org_c")).rejects.toThrow("workos down")
  })
})

describe("getOrgFeatureFlags", () => {
  const flag = (slug: string, enabled = true) => ({ slug, enabled })

  beforeEach(() => {
    vi.useFakeTimers()
    getOrganization.mockReset()
    listOrganizationFeatureFlags.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it("asks WorkOS once a minute per org, by the org's id, and leaves the metadata alone", async () => {
    listOrganizationFeatureFlags.mockResolvedValue({ data: [flag("music"), flag("costs")] })
    expect(await getOrgFeatureFlags("org_d")).toEqual(new Set(["music", "costs"]))
    expect(await getOrgFeatureFlags("org_d")).toEqual(new Set(["music", "costs"]))
    expect(listOrganizationFeatureFlags).toHaveBeenCalledTimes(1)
    expect(listOrganizationFeatureFlags).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org_d" }),
    )

    vi.advanceTimersByTime(61_000)
    listOrganizationFeatureFlags.mockResolvedValue({ data: [] })
    expect(await getOrgFeatureFlags("org_d")).toEqual(new Set())
    expect(getOrganization).not.toHaveBeenCalled()
  })

  it("leaves out a flag WorkOS lists as disabled", async () => {
    listOrganizationFeatureFlags.mockResolvedValue({ data: [flag("music", false), flag("costs")] })
    expect(await getOrgFeatureFlags("org_e")).toEqual(new Set(["costs"]))
  })

  it("keeps the last answer when WorkOS fails, without asking again for a minute", async () => {
    listOrganizationFeatureFlags.mockResolvedValue({ data: [flag("music")] })
    await getOrgFeatureFlags("org_f")

    vi.advanceTimersByTime(61_000)
    listOrganizationFeatureFlags.mockRejectedValue(new Error("workos down"))
    expect(await getOrgFeatureFlags("org_f")).toEqual(new Set(["music"]))
    expect(await getOrgFeatureFlags("org_f")).toEqual(new Set(["music"]))
    expect(listOrganizationFeatureFlags).toHaveBeenCalledTimes(2)
  })

  it("throws when WorkOS fails and there is no earlier answer", async () => {
    listOrganizationFeatureFlags.mockRejectedValue(new Error("workos down"))
    await expect(getOrgFeatureFlags("org_g")).rejects.toThrow("workos down")
  })
})
