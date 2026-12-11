import { afterEach, describe, expect, it, vi } from "vitest"
import { aiAllowed, setAiDefault } from "@notegruva/core/ai-policy"

const getOrgFeatureFlags = vi.fn<(orgId: string) => Promise<ReadonlySet<string>>>()
vi.mock("@/lib/auth", () => ({ getOrgFeatureFlags }))
vi.mock("@/db/index", () => ({ db: {} }))

const { ORG_FEATURES, orgHasFeature, withOrgFeature } = await import("@/lib/org-features")

afterEach(() => {
  setAiDefault(true)
  getOrgFeatureFlags.mockReset()
})

describe("orgHasFeature", () => {
  it("is true only for the flags WorkOS lists for the org", async () => {
    getOrgFeatureFlags.mockResolvedValue(new Set(["music", "costs"]))
    expect(await orgHasFeature("org_1", "music")).toBe(true)
    expect(await orgHasFeature("org_1", "costs")).toBe(true)
    expect(await orgHasFeature("org_1", "ai")).toBe(false)
    expect(getOrgFeatureFlags).toHaveBeenCalledWith("org_1")
  })

  it("takes a definition too, and it need not be registered", async () => {
    getOrgFeatureFlags.mockResolvedValue(new Set(["ai", "beta"]))
    expect(await orgHasFeature("org_1", ORG_FEATURES.ai)).toBe(true)
    expect(await orgHasFeature("org_1", { key: "beta" })).toBe(true)
  })

  it("is false for an org with no flags", async () => {
    getOrgFeatureFlags.mockResolvedValue(new Set())
    expect(await orgHasFeature("org_1", "ai")).toBe(false)
  })

  it("is false when WorkOS cannot be reached", async () => {
    getOrgFeatureFlags.mockRejectedValue(new Error("workos down"))
    expect(await orgHasFeature("org_1", "ai")).toBe(false)
  })
})

describe("withOrgFeature", () => {
  it("ai: allows model calls for an org that has the flag", async () => {
    setAiDefault(false)
    getOrgFeatureFlags.mockResolvedValue(new Set(["ai"]))
    expect(await withOrgFeature("org_1", "ai", async () => aiAllowed())).toBe(true)
  })

  it("ai: blocks model calls for an org without it, whatever the default", async () => {
    setAiDefault(true)
    getOrgFeatureFlags.mockResolvedValue(new Set())
    expect(await withOrgFeature("org_1", ORG_FEATURES.ai, async () => aiAllowed())).toBe(false)
  })

  it("applies a definition's own scope with the org's answer", async () => {
    getOrgFeatureFlags.mockResolvedValue(new Set(["beta"]))
    const seen: boolean[] = []
    const beta = {
      key: "beta",
      scope: <T>(enabled: boolean, fn: () => T): T => {
        seen.push(enabled)
        return fn()
      },
    }
    expect(await withOrgFeature("org_1", beta, async () => "ran")).toBe("ran")
    expect(seen).toEqual([true])
  })

  it("just runs the work for a flag with no scope, without asking WorkOS", async () => {
    expect(await withOrgFeature("org_1", { key: "beta" }, async () => "ran")).toBe("ran")
    expect(getOrgFeatureFlags).not.toHaveBeenCalled()
  })
})
