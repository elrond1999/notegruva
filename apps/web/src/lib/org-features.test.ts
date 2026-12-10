import { afterEach, describe, expect, it, vi } from "vitest"
import { aiAllowed, setAiDefault } from "@notegruva/core/ai-policy"

const getOrgMetadata = vi.fn<(orgId: string) => Promise<Record<string, string>>>()
vi.mock("@/lib/auth", () => ({ getOrgMetadata }))
vi.mock("@/db/index", () => ({ db: {} }))

const { ORG_FEATURES, featureEnabledIn, orgHasFeature, withOrgFeature } = await import(
  "@/lib/org-features"
)

afterEach(() => {
  setAiDefault(true)
  getOrgMetadata.mockReset()
})

describe("featureEnabledIn", () => {
  it("an org with no metadata has no feature", () => {
    expect(featureEnabledIn({}, "ai")).toBe(false)
    expect(featureEnabledIn(undefined, "ai")).toBe(false)
  })

  it("only the exact value enables a feature", () => {
    expect(featureEnabledIn({ ai: "enabled" }, "ai")).toBe(true)
    for (const value of ["true", "Enabled", "yes", "", "disabled"]) {
      expect(featureEnabledIn({ ai: value }, "ai")).toBe(false)
    }
  })

  it("takes a key or a definition, and a definition need not be registered", () => {
    expect(featureEnabledIn({ ai: "enabled" }, ORG_FEATURES.ai)).toBe(true)
    expect(featureEnabledIn({ beta: "enabled" }, { key: "beta" })).toBe(true)
  })

  it("a demo org gets no feature from its plan", () => {
    expect(featureEnabledIn({ plan: "demo" }, "ai")).toBe(false)
  })
})

describe("the music flag", () => {
  it("is its own key, enabled by the same value, and changes no setting by itself", () => {
    expect(ORG_FEATURES.music.key).toBe("music")
    expect(featureEnabledIn({ music: "enabled" }, "music")).toBe(true)
    expect(featureEnabledIn({ ai: "enabled" }, "music")).toBe(false)
    expect("scope" in ORG_FEATURES.music).toBe(false)
  })
})

describe("orgHasFeature", () => {
  it("reads the org's metadata", async () => {
    getOrgMetadata.mockResolvedValue({ ai: "enabled" })
    expect(await orgHasFeature("org_1", "ai")).toBe(true)
    expect(getOrgMetadata).toHaveBeenCalledWith("org_1")
  })

  it("is false when WorkOS cannot be reached", async () => {
    getOrgMetadata.mockRejectedValue(new Error("workos down"))
    expect(await orgHasFeature("org_1", "ai")).toBe(false)
  })
})

describe("withOrgFeature", () => {
  it("ai: allows model calls for an org that has the flag", async () => {
    setAiDefault(false)
    getOrgMetadata.mockResolvedValue({ ai: "enabled" })
    expect(await withOrgFeature("org_1", "ai", async () => aiAllowed())).toBe(true)
  })

  it("ai: blocks model calls for an org without it, whatever the default", async () => {
    setAiDefault(true)
    getOrgMetadata.mockResolvedValue({})
    expect(await withOrgFeature("org_1", ORG_FEATURES.ai, async () => aiAllowed())).toBe(false)
  })

  it("applies a definition's own scope with the org's answer", async () => {
    getOrgMetadata.mockResolvedValue({ beta: "enabled" })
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
    expect(getOrgMetadata).not.toHaveBeenCalled()
  })
})
