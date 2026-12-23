import { describe, expect, it } from "vitest"
import { parseSplitSuggestion, planSplit, type SplitSuggestion } from "./split-suggestion.js"

const suggestion: SplitSuggestion = {
  pieces: [
    { fileIds: ["a1", "a2", "a3"], titleGuess: "Loch Lomond", confidence: 0.9 },
    { fileIds: ["b1", "b2", "b3", "b4"], titleGuess: "Highland Cathedral", confidence: 0.9 },
    { fileIds: ["c1", "c2", "c3"], titleGuess: "", confidence: 0.7 },
  ],
  detectedAt: "2026-10-25T12:00:00.000Z",
}

describe("parseSplitSuggestion", () => {
  it("reads what analysis stored", () => {
    expect(parseSplitSuggestion(JSON.parse(JSON.stringify(suggestion)))).toEqual(suggestion)
  })

  it("reads which edition a piece is, and drops a word it does not know", () => {
    const [first, second] = suggestion.pieces
    const stored = { pieces: [{ ...first, edition: "ordinary" }, { ...second, edition: "other" }], detectedAt: "" }
    expect(parseSplitSuggestion(stored)?.pieces.map((p) => p.edition)).toEqual(["ordinary", undefined])
  })

  it("rejects null, garbage and fewer than two pieces", () => {
    expect(parseSplitSuggestion(null)).toBeNull()
    expect(parseSplitSuggestion("x")).toBeNull()
    expect(parseSplitSuggestion({ pieces: [{ fileIds: [1] }, { fileIds: ["a"] }] })).toBeNull()
    expect(parseSplitSuggestion({ pieces: [suggestion.pieces[0]] })).toBeNull()
  })
})

describe("planSplit", () => {
  it("keeps the largest piece and moves the others", () => {
    const plan = planSplit(suggestion, new Set(["a1", "a2", "a3", "b1", "b2", "b3", "b4", "c1", "c2", "c3"]))
    expect(plan?.keep.titleGuess).toBe("Highland Cathedral")
    expect(plan?.others.map((p) => p.fileIds)).toEqual([["a1", "a2", "a3"], ["c1", "c2", "c3"]])
  })

  it("drops pages that left the set since, and pieces left empty", () => {
    const plan = planSplit(suggestion, new Set(["a1", "a2", "b1", "x"]))
    expect(plan?.keep.fileIds).toEqual(["a1", "a2"])
    expect(plan?.others.map((p) => p.fileIds)).toEqual([["b1"]])
  })

  it("keeps the edition with ordinary part names, also when it is the smaller one", () => {
    const editions = {
      pieces: [
        { edition: "ordinary" as const, fileIds: ["a1"], titleGuess: "Evening Song", confidence: 1 },
        { edition: "flex" as const, fileIds: ["b1", "b2"], titleGuess: "Evening Song", confidence: 1 },
      ],
    }
    const plan = planSplit(editions, new Set(["a1", "b1", "b2"]))
    expect(plan?.keep.edition).toBe("ordinary")
    expect(plan?.others.map((p) => p.edition)).toEqual(["flex"])
  })

  it("is nothing when fewer than two pieces still have pages", () => {
    expect(planSplit(suggestion, new Set(["a1", "a2"]))).toBeNull()
    expect(planSplit(suggestion, new Set())).toBeNull()
  })
})
