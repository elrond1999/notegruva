import { describe, it, expect } from "vitest"
import { DeadlineError, withDeadline } from "./deadline.js"

describe("withDeadline", () => {
  it("gives the value of a call that finishes in time", async () => {
    expect(await withDeadline(Promise.resolve(7), 50, "the call")).toBe(7)
  })

  it("passes on the error of a call that fails in time", async () => {
    await expect(withDeadline(Promise.reject(new Error("boom")), 50, "the call")).rejects.toThrow("boom")
  })

  it("stops waiting for a call that never returns, and names it", async () => {
    const never = new Promise<number>(() => {})
    const err = await withDeadline(never, 20, "tracing.stop").catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DeadlineError)
    expect((err as Error).message).toContain("tracing.stop")
  })
})
