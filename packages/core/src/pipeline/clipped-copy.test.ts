import { describe, expect, it } from "vitest"
import { CLIPPED_MARGIN, clippedLetters, edgeLines, lettersGained, preferWholeCopies } from "./clipped-copy.js"

// Header lines of one page of *Highlights From GREASE*, whole and as a copy
// cut on the left before it was scanned.
const whole = [
  "Highlights From GREASE",
  "B TENOR SAXOPHONE",
  "Arranged by PAUL MURTHA",
  "Highlights from Grease - 1",
  "Copyright 2003 Jim Jacobs",
]
const clipped = ["ighlights From GREASE", "ENOR SAXOPHONE", "Arranged by PAUL MURTH", "hlights from Grease - 1", "Copyright 2003 Jim Jacobs"]

describe("clippedLetters", () => {
  it("scores the copy that lost letters at the ends of its lines higher", () => {
    const scores = clippedLetters([
      { id: "whole", lines: whole },
      { id: "clipped", lines: clipped },
    ])
    expect(scores.get("clipped")!).toBeGreaterThanOrEqual(CLIPPED_MARGIN)
    expect(scores.get("whole")!).toBeLessThan(0)
  })

  it("scores two copies of one uncut scan alike", () => {
    const scores = clippedLetters([
      { id: "a", lines: whole },
      { id: "b", lines: whole },
    ])
    expect([scores.get("a"), scores.get("b")]).toEqual([0, 0])
  })

  it("ignores short lines and lines that only start the same way", () => {
    const scores = clippedLetters([
      { id: "a", lines: ["mf", "Moderately", "Fast Rock"] },
      { id: "b", lines: ["f", "Moderately with a lot of swing and more", "Fast"] },
    ])
    expect([scores.get("a"), scores.get("b")]).toEqual([0, 0])
  })
})

describe("preferWholeCopies", () => {
  const lines: Record<string, readonly string[]> = { cut: clipped, good: whole, good2: whole }
  const base = { textOf: (id: string) => (lines[id] ? { lines: lines[id] } : undefined), sameRank: () => true }

  it("puts the whole copy in use, and the clipped one behind it", () => {
    const { duplicates, replaced } = preferWholeCopies(
      [
        { fileId: "good", duplicateOfId: "cut" },
        { fileId: "good2", duplicateOfId: "cut" },
      ],
      base,
    )
    expect(duplicates).toEqual([
      { fileId: "cut", duplicateOfId: "good" },
      { fileId: "good2", duplicateOfId: "good" },
    ])
    expect(replaced).toEqual(new Map([["good", "cut"]]))
  })

  it("keeps the copy in use when it is whole already", () => {
    const links = [{ fileId: "cut", duplicateOfId: "good" }]
    expect(preferWholeCopies(links, base)).toEqual({ duplicates: links, replaced: new Map() })
  })

  it("leaves a copy that ranks higher on an earlier key alone (approved, not cut by the scanner)", () => {
    const links = [{ fileId: "good", duplicateOfId: "cut" }]
    expect(preferWholeCopies(links, { ...base, sameRank: () => false }).replaced.size).toBe(0)
    expect(preferWholeCopies(links, { ...base, keep: (id) => id === "cut" }).replaced.size).toBe(0)
  })

  it("does nothing when a copy has no text to compare", () => {
    const links = [{ fileId: "blank", duplicateOfId: "cut" }]
    expect(preferWholeCopies(links, base).replaced.size).toBe(0)
  })

  it("follows a chain to the copy in use", () => {
    const { duplicates } = preferWholeCopies(
      [
        { fileId: "good2", duplicateOfId: "good" },
        { fileId: "good", duplicateOfId: "cut" },
      ],
      { ...base, textOf: (id: string) => (id === "good2" || !lines[id] ? undefined : { lines: lines[id] }) },
    )
    expect(duplicates).toEqual([
      { fileId: "good2", duplicateOfId: "good" },
      { fileId: "cut", duplicateOfId: "good" },
    ])
  })
})

describe("edgeLines", () => {
  const lines = [
    { text: "Highlights From GREASE", centerY: 100 },
    { text: "aaaaaaaa aaaa", centerY: 1500 },
    { text: "Highlights from Grease - 1", centerY: 3800 },
    { text: "no position" },
  ]

  it("keeps the header and footer lines, not the music between them", () => {
    expect(edgeLines(lines, 4000)).toEqual(["Highlights From GREASE", "Highlights from Grease - 1", "no position"])
  })

  it("keeps every line when the page height is not known", () => {
    expect(edgeLines(lines, undefined)).toHaveLength(4)
  })
})

describe("lettersGained", () => {
  it("counts what the candidate shows more, head to head", () => {
    expect(lettersGained({ id: "a", lines: clipped }, { id: "b", lines: whole })).toBeGreaterThanOrEqual(CLIPPED_MARGIN)
    expect(lettersGained({ id: "b", lines: whole }, { id: "a", lines: clipped })).toBeLessThanOrEqual(-CLIPPED_MARGIN)
  })

  it("ignores a whole word OCR dropped or a digit", () => {
    expect(lettersGained({ id: "a", lines: ["in tempo rubato"] }, { id: "b", lines: ["5 in tempo rubato"] })).toBe(0)
    expect(lettersGained({ id: "a", lines: ["Moderately swing"] }, { id: "b", lines: ["Moderately swing time"] })).toBe(0)
  })
})
