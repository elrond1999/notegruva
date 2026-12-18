import { describe, expect, it } from "vitest"
import { shouldAskAgain, stepChanges, stepViewKey } from "./processing-steps"

const all = () => true

describe("stepChanges", () => {
  it("reports every set of a first view", () => {
    expect(stepChanges(null, { a: "analyzing", b: "file_processing" })).toEqual([
      { id: "a", step: "analyzing" },
      { id: "b", step: "file_processing" },
    ])
    expect(stepChanges(null, {})).toEqual([])
  })

  it("reports a new step, a new set and a set that is no longer processed", () => {
    expect(stepChanges({ a: "deduping", b: "storing" }, { a: "analyzing", c: "file_processing" })).toEqual([
      { id: "a", step: "analyzing" },
      { id: "c", step: "file_processing" },
      { id: "b", step: null },
    ])
  })

  it("reports nothing when nothing changed", () => {
    expect(stepChanges({ a: "analyzing" }, { a: "analyzing" })).toEqual([])
  })
})

describe("shouldAskAgain", () => {
  it("asks when the place shows a set at another step", () => {
    expect(shouldAskAgain({ a: "deduping" }, [{ id: "a", step: "analyzing" }], all, new Set())).toBe(true)
    // It still shows a set the other place saw finish.
    expect(shouldAskAgain({ a: "storing" }, [{ id: "a", step: null }], all, new Set())).toBe(true)
    // It does not know yet that a set is being processed.
    expect(shouldAskAgain({}, [{ id: "a", step: "file_processing" }], all, new Set())).toBe(true)
  })

  it("asks nothing when it already agrees", () => {
    expect(shouldAskAgain({ a: "analyzing" }, [{ id: "a", step: "analyzing" }], all, new Set())).toBe(false)
    expect(shouldAskAgain({}, [{ id: "a", step: null }], all, new Set())).toBe(false)
  })

  it("leaves out sets the place does not show", () => {
    const onlyA = (id: string) => id === "a"
    expect(shouldAskAgain({}, [{ id: "b", step: "analyzing" }], onlyA, new Set())).toBe(false)
  })

  it("asks once about the same disagreement, so two places cannot keep asking", () => {
    const asked = new Set<string>()
    const changes = [{ id: "a", step: "file_processing" }]
    expect(shouldAskAgain({}, changes, all, asked)).toBe(true)
    expect(shouldAskAgain({}, changes, all, asked)).toBe(false)
    // Another step is another disagreement.
    expect(shouldAskAgain({}, [{ id: "a", step: "deduping" }], all, asked)).toBe(true)
  })
})

describe("stepViewKey", () => {
  it("is the same for the same view in any order, and null before the first answer", () => {
    expect(stepViewKey({ a: "x", b: "y" })).toBe(stepViewKey({ b: "y", a: "x" }))
    expect(stepViewKey({ a: "x" })).not.toBe(stepViewKey({ a: "y" }))
    expect(stepViewKey(null)).toBeNull()
  })
})
