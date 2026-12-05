import { describe, it, expect } from "vitest"
import { parseGlyphText } from "./rehearsal-local.js"

describe("parseGlyphText", () => {
  it("accepts a clean single letter", () => {
    expect(parseGlyphText("K")).toEqual({ letter: "K", dirty: false })
    expect(parseGlyphText(" l ")).toEqual({ letter: "L", dirty: false })
  })

  it("accepts a letter with frame-stroke remnants, marked dirty", () => {
    expect(parseGlyphText("C)")).toEqual({ letter: "C", dirty: true })
    expect(parseGlyphText("(B")).toEqual({ letter: "B", dirty: true })
  })

  it("reads a lone zero as the letter O", () => {
    expect(parseGlyphText("0")).toEqual({ letter: "O", dirty: true })
    expect(parseGlyphText("0)")).toEqual({ letter: "O", dirty: true })
  })

  it("rejects multi-glyph reads", () => {
    expect(parseGlyphText("OS")).toBeNull()
    expect(parseGlyphText("E 4")).toBeNull()
    expect(parseGlyphText("10")).toBeNull() // circled number, not a mark
    expect(parseGlyphText("ABC")).toBeNull()
  })

  it("rejects digits other than the O-lookalike zero", () => {
    expect(parseGlyphText("8")).toBeNull()
    expect(parseGlyphText("3")).toBeNull()
  })

  it("rejects empty and over-long reads", () => {
    expect(parseGlyphText("")).toBeNull()
    expect(parseGlyphText("    ")).toBeNull()
    expect(parseGlyphText("Solo")).toBeNull()
  })
})
