import { describe, expect, it } from "vitest"
import { processingStep, type ProcessingStep } from "@/lib/note-set-status"
import { processingBarParts, processingProgressText } from "./processing-progress"

function step(pipelineStatus: string): ProcessingStep {
  const found = processingStep(pipelineStatus)
  if (!found) throw new Error(pipelineStatus)
  return found
}

describe("processingProgressText", () => {
  it("counts the pages while they are read", () => {
    expect(processingProgressText({ step: step("file_processing"), pages: { done: 34, total: 36 } })).toBe(
      "Leser sidene, 34 av 36",
    )
  })

  it("says the step alone after that, or when there is nothing to count", () => {
    expect(processingProgressText({ step: step("analyzing"), pages: { done: 36, total: 36 } })).toBe("Finner stemmene")
    expect(processingProgressText({ step: step("file_processing"), pages: null })).toBe("Leser sidene")
    expect(processingProgressText({ step: step("file_processing"), pages: { done: 0, total: 0 } })).toBe("Leser sidene")
  })
})

describe("processingBarParts", () => {
  it("gives reading the pages half the bar, filled page by page", () => {
    const parts = processingBarParts({ step: step("file_processing"), pages: { done: 9, total: 36 } })
    expect(parts).toEqual([
      { weight: 3, fill: 0.25, running: true },
      { weight: 1, fill: 0, running: false },
      { weight: 1, fill: 0, running: false },
      { weight: 1, fill: 0, running: false },
    ])
    const total = parts.reduce((sum, p) => sum + p.weight, 0)
    expect(parts[0].weight / total).toBe(0.5)
  })

  it("fills the steps that are done and runs the current one", () => {
    expect(processingBarParts({ step: step("analyzing"), pages: null })).toEqual([
      { weight: 3, fill: 1, running: false },
      { weight: 1, fill: 1, running: false },
      { weight: 1, fill: 1, running: true },
      { weight: 1, fill: 0, running: false },
    ])
  })

  it("fills the first part when the page count is not known", () => {
    expect(processingBarParts({ step: step("file_processing"), pages: null })[0]).toEqual({
      weight: 3,
      fill: 1,
      running: true,
    })
  })
})
