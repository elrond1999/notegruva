import { afterEach, expect, it, vi } from "vitest"
import { orgHasFeature } from "@/lib/org-features"
import { readerBlock } from "./library"

vi.mock("@/lib/org-features", () => ({ orgHasFeature: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it("requires an installed homr reader even with music permission", async () => {
  vi.stubEnv("STUDIO_HOMR_PYTHON", "")
  vi.mocked(orgHasFeature).mockResolvedValue(true)
  expect(await readerBlock("test-org", "homr")).toContain("ikke installert")
})

it("requires music permission on staging even if AI and the dev override are enabled", async () => {
  vi.stubEnv("NODE_ENV", "production")
  vi.stubEnv("STUDIO_HOMR_PYTHON", "/opt/homr/bin/python")
  vi.stubEnv("STUDIO_DEV_MUSIC_ORG", "test-org")
  vi.mocked(orgHasFeature).mockImplementation(async (_, flag) => flag === "ai")
  expect(await readerBlock("test-org", "homr")).toContain("musikklesing")
})

it("can read locally with music permission alone", async () => {
  vi.stubEnv("STUDIO_HOMR_PYTHON", "/opt/homr/bin/python")
  vi.stubEnv("OPENAI_API_KEY", "")
  vi.mocked(orgHasFeature).mockImplementation(async (_, flag) => flag === "music")
  expect(await readerBlock("test-org", "homr")).toBe("")
  expect(await readerBlock("test-org", "openai")).toContain("AI-lesing")
})
