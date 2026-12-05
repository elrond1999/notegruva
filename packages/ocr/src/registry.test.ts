import { describe, it, expect, afterEach } from "vitest"
import { getOcrProvider, registerOcrProvider } from "./registry.js"
import { paddleOcrProvider } from "./paddle.js"
import type { OcrProvider } from "./types.js"

const originalEnv = process.env.OCR_PROVIDER

afterEach(() => {
  if (originalEnv === undefined) delete process.env.OCR_PROVIDER
  else process.env.OCR_PROVIDER = originalEnv
})

describe("getOcrProvider", () => {
  it("defaults to the Paddle provider", async () => {
    delete process.env.OCR_PROVIDER
    expect(await getOcrProvider()).toBe(paddleOcrProvider)
  })

  it("falls back to Paddle for an unknown OCR_PROVIDER", async () => {
    process.env.OCR_PROVIDER = "does-not-exist"
    expect(await getOcrProvider()).toBe(paddleOcrProvider)
  })

  it("resolves a registered provider by name", async () => {
    const fake: OcrProvider = {
      name: "fake",
      available: async () => true,
      detect: async () => [{ text: "hello", mean: 1 }],
      recognize: async () => "hello",
    }
    registerOcrProvider("fake", () => fake)
    process.env.OCR_PROVIDER = "fake"
    const provider = await getOcrProvider()
    expect(provider).toBe(fake)
    expect(await provider.recognize(Buffer.from(""))).toBe("hello")
  })
})
