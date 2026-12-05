import { describe, expect, it } from "vitest"
import { checkDatabase } from "./db-health"

describe("checkDatabase", () => {
  it("is ok when the query answers", async () => {
    const result = await checkDatabase({ execute: async () => ({ rows: [{ "?column?": 1 }] }) })
    expect(result.ok).toBe(true)
    expect(result.error).toBeUndefined()
  })

  it("reports the error when the query fails", async () => {
    const result = await checkDatabase({
      execute: async () => {
        throw new Error("connection refused")
      },
    })
    expect(result).toMatchObject({ ok: false, error: "connection refused" })
  })

  it("gives up after the timeout", async () => {
    const result = await checkDatabase({ execute: () => new Promise(() => {}) }, 20)
    expect(result).toMatchObject({ ok: false, error: "no answer within 20 ms" })
  })
})
