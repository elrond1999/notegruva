import { describe, expect, it } from "vitest"
import { previewCounter, previewStep, steppedIndex } from "./suggestion-preview-model"

describe("suggestion preview", () => {
  it("steps with the arrow keys only", () => {
    expect(previewStep("ArrowLeft")).toBe(-1)
    expect(previewStep("ArrowRight")).toBe(1)
    expect(previewStep("Enter")).toBeNull()
  })

  it("stays inside the list", () => {
    expect(steppedIndex(0, -1, 3)).toBe(0)
    expect(steppedIndex(1, 1, 3)).toBe(2)
    expect(steppedIndex(2, 1, 3)).toBe(2)
  })

  it("counts only when there is more than one page", () => {
    expect(previewCounter(1, 12)).toBe("2 av 12")
    expect(previewCounter(0, 1)).toBeNull()
  })
})
