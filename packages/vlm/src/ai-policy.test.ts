import { afterEach, describe, expect, it } from "vitest"
import { aiAllowed, runWithAi, setAiDefault } from "./ai-policy.js"

describe("ai policy", () => {
  afterEach(() => setAiDefault(false))

  it("does not allow by default, so nothing is sent unless a caller says so", () => {
    expect(aiAllowed()).toBe(false)
  })

  it("follows the host's default outside a scope", () => {
    setAiDefault(true)
    expect(aiAllowed()).toBe(true)
  })

  it("a scope wins over the default, across awaits", async () => {
    setAiDefault(false)
    const inside = await runWithAi(true, async () => {
      await new Promise((r) => setTimeout(r, 1))
      return aiAllowed()
    })
    expect(inside).toBe(true)
    expect(aiAllowed()).toBe(false)
  })

  it("keeps two scopes running at once apart", async () => {
    const [a, b] = await Promise.all([
      runWithAi(false, async () => {
        await new Promise((r) => setTimeout(r, 5))
        return aiAllowed()
      }),
      runWithAi(true, async () => aiAllowed()),
    ])
    expect([a, b]).toEqual([false, true])
  })
})
