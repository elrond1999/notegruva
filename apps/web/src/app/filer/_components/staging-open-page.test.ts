import { describe, expect, it } from "vitest"
import { pageAfterRemoval } from "./staging-open-page"

describe("pageAfterRemoval", () => {
  const before = ["a", "b", "c", "d", "e"]

  it("stays on the page when it is still there", () => {
    expect(pageAfterRemoval(before, ["a", "c", "d"], "c")).toBe("c")
  })

  it("goes to the next page still there", () => {
    expect(pageAfterRemoval(before, ["a", "e"], "b")).toBe("e")
  })

  it("goes back when nothing after it is left", () => {
    expect(pageAfterRemoval(before, ["a", "b"], "d")).toBe("b")
  })

  it("closes when no page is left", () => {
    expect(pageAfterRemoval(before, [], "c")).toBe(null)
  })

  it("falls back to the first page for an unknown id", () => {
    expect(pageAfterRemoval(before, ["b", "c"], "zz")).toBe("b")
  })
})
