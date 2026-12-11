import { describe, it, expect, afterEach } from "vitest"
import { getVlmProvider, registerVlmProvider } from "./registry.js"
import type { VlmProvider } from "./types.js"

const originalProvider = process.env.VLM_PROVIDER
const originalKey = process.env.ANTHROPIC_API_KEY
const originalGeminiKey = process.env.GEMINI_API_KEY
const originalGoogleKey = process.env.GOOGLE_API_KEY

afterEach(() => {
  if (originalProvider === undefined) delete process.env.VLM_PROVIDER
  else process.env.VLM_PROVIDER = originalProvider
  if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = originalKey
  if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY
  else process.env.GEMINI_API_KEY = originalGeminiKey
  if (originalGoogleKey === undefined) delete process.env.GOOGLE_API_KEY
  else process.env.GOOGLE_API_KEY = originalGoogleKey
})

describe("getVlmProvider", () => {
  it("defaults to the Anthropic provider", () => {
    delete process.env.VLM_PROVIDER
    expect(getVlmProvider().name).toBe("anthropic")
  })

  it("Anthropic availability tracks the API key", () => {
    delete process.env.VLM_PROVIDER
    delete process.env.ANTHROPIC_API_KEY
    expect(getVlmProvider().available()).toBe(false)
    process.env.ANTHROPIC_API_KEY = "test-key"
    expect(getVlmProvider().available()).toBe(true)
  })

  it("routes to the OpenAI provider behind VLM_PROVIDER=openai", () => {
    process.env.VLM_PROVIDER = "openai"
    expect(getVlmProvider().name).toBe("openai")
  })

  it("routes to the Gemini provider behind VLM_PROVIDER=gemini", () => {
    process.env.VLM_PROVIDER = "gemini"
    expect(getVlmProvider().name).toBe("gemini")
  })

  it("Gemini availability tracks GEMINI_API_KEY with GOOGLE_API_KEY fallback", () => {
    process.env.VLM_PROVIDER = "gemini"
    delete process.env.GEMINI_API_KEY
    delete process.env.GOOGLE_API_KEY
    expect(getVlmProvider().available()).toBe(false)
    process.env.GOOGLE_API_KEY = "test-key"
    expect(getVlmProvider().available()).toBe(true)
    delete process.env.GOOGLE_API_KEY
    process.env.GEMINI_API_KEY = "test-key"
    expect(getVlmProvider().available()).toBe(true)
  })

  it("resolves a registered provider and falls back for unknown names", () => {
    const fake: VlmProvider = {
      name: "fake",
      available: () => true,
      transcribe: async () => ({ text: "ok" }),
    }
    registerVlmProvider("fake", () => fake)
    process.env.VLM_PROVIDER = "fake"
    expect(getVlmProvider()).toBe(fake)

    process.env.VLM_PROVIDER = "nope"
    expect(getVlmProvider().name).toBe("anthropic")
  })
})
