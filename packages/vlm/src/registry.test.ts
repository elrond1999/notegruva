import { describe, it, expect, afterEach } from "vitest"
import { getVlmProvider, registerVlmProvider } from "./registry.js"
import type { VlmProvider } from "./types.js"

const originalProvider = process.env.VLM_PROVIDER

afterEach(() => {
  if (originalProvider === undefined) delete process.env.VLM_PROVIDER
  else process.env.VLM_PROVIDER = originalProvider
})

describe("getVlmProvider", () => {
  it("answers a provider that is never available when nothing is selected", async () => {
    delete process.env.VLM_PROVIDER
    const provider = getVlmProvider()
    expect(provider.name).toBe("none")
    expect(provider.available()).toBe(false)
    expect(await provider.transcribe({ image: Buffer.alloc(0), prompt: "" })).toEqual({ text: null })
  })

  it("holds no vendor provider: the old names resolve to none, with a key in the environment too", () => {
    const keys = ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY"] as const
    const before = keys.map((k) => process.env[k])
    for (const k of keys) process.env[k] = "test-key"
    try {
      for (const name of ["anthropic", "gemini", "openai"]) {
        process.env.VLM_PROVIDER = name
        expect(getVlmProvider().name).toBe("none")
        expect(getVlmProvider().available()).toBe(false)
      }
    } finally {
      keys.forEach((k, i) => {
        if (before[i] === undefined) delete process.env[k]
        else process.env[k] = before[i]
      })
    }
  })

  it("resolves a registered provider, and none for an unknown name", () => {
    const fake: VlmProvider = {
      name: "fake",
      available: () => true,
      transcribe: async () => ({ text: "ok" }),
    }
    registerVlmProvider("fake", () => fake)
    process.env.VLM_PROVIDER = "fake"
    expect(getVlmProvider()).toBe(fake)

    process.env.VLM_PROVIDER = "nope"
    expect(getVlmProvider().name).toBe("none")
  })
})
