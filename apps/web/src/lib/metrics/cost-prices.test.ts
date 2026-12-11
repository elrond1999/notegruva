import { describe, expect, it } from "vitest"
import { tokensUsd } from "./cost-prices.js"

const tokens = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0 }

describe("tokensUsd", () => {
  it("prices Luna fresh input, cache reads and output at the effective tier", () => {
    expect(tokensUsd("gpt-6-luna", tokens, "default")).toBeCloseTo(0.61, 12)
    expect(tokensUsd("gpt-6-luna-snapshot", tokens, "flex")).toBeCloseTo(0.305, 12)
  })

  it("leaves Luna unpriced when the effective tier is missing or unknown", () => {
    expect(tokensUsd("gpt-6-luna", tokens)).toBeNull()
    expect(tokensUsd("gpt-6-luna", tokens, "other")).toBeNull()
  })

  it("keeps legacy pricing for Anthropic rows without tier details", () => {
    expect(tokensUsd("claude-haiku-5-5", tokens)).toBeCloseTo(0.61, 12)
  })
})
