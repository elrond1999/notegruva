import { describe, it, expect } from "vitest"
import { detectBoilerplateLines, stripBoilerplateLines } from "./boilerplate.js"

describe("detectBoilerplateLines", () => {
  it("flags a line that appears on every page", () => {
    const result = detectBoilerplateLines([
      "1st Flute\narranged by Sammy Nestico\nLight and Spiritedly",
      "1st Oboe\narranged by Sammy Nestico\nLight and Spiritedly",
      "1st Clarinet\narranged by Sammy Nestico\nLight and Spiritedly",
      "Trombone 1\narranged by Sammy Nestico\nLight and Spiritedly",
    ])
    expect(result.has("arranged by sammy nestico")).toBe(true)
    expect(result.has("light and spiritedly")).toBe(true)
    expect(result.has("1st flute")).toBe(false)
    expect(result.has("trombone 1")).toBe(false)
  })

  it("ignores ultra-short lines as candidates", () => {
    const result = detectBoilerplateLines([
      "Page A content\ne\n0\n.",
      "Page B content\ne\n0\n.",
      "Page C content\ne\n0\n.",
    ])
    expect(result.has("e")).toBe(false)
    expect(result.has("0")).toBe(false)
  })

  it("respects the 3-page minimum (returns empty for 2-page sets)", () => {
    const result = detectBoilerplateLines([
      "shared footer line\nunique A",
      "shared footer line\nunique B",
    ])
    expect(result.size).toBe(0)
  })

  it("counts a repeated line on the same page only once", () => {
    // A line appearing 3× on one of three pages is on 1/3 pages, not 3/3.
    const result = detectBoilerplateLines([
      "foo bar baz\nfoo bar baz\nfoo bar baz",
      "different content here",
      "another page entirely",
    ])
    expect(result.has("foo bar baz")).toBe(false)
  })

  it("applies the 50%-of-pages rule with rounding", () => {
    // 5 pages, line on 3 of them → 60% ≥ 50% → flagged.
    const result = detectBoilerplateLines([
      "common\nunique-1",
      "common\nunique-2",
      "common\nunique-3",
      "unique-4",
      "unique-5",
    ])
    expect(result.has("common")).toBe(true)
  })

  it("does not flag lines below the 50% bar", () => {
    // 5 pages, line on 2 of them → 40% < 50%.
    const result = detectBoilerplateLines([
      "common\nunique-1",
      "common\nunique-2",
      "unique-3",
      "unique-4",
      "unique-5",
    ])
    expect(result.has("common")).toBe(false)
  })

  it("normalizes casing and punctuation when matching", () => {
    const result = detectBoilerplateLines([
      "Arranged by: Sammy Nestico",
      "ARRANGED BY SAMMY NESTICO",
      "arranged by sammy nestico.",
      "arranged by sammy nestico!",
    ])
    expect(result.has("arranged by sammy nestico")).toBe(true)
  })
})

describe("stripBoilerplateLines", () => {
  it("drops boilerplate lines and keeps the rest verbatim", () => {
    const result = stripBoilerplateLines(
      "1st Flute\narranged by Sammy Nestico\nLight and Spiritedly",
      new Set(["arranged by sammy nestico", "light and spiritedly"]),
    )
    expect(result).toBe("1st Flute")
  })

  it("returns the input unchanged when the strip set is empty", () => {
    const input = "anything\nat all"
    expect(stripBoilerplateLines(input, new Set())).toBe(input)
  })

  it("matches case-insensitively via normalization", () => {
    const result = stripBoilerplateLines(
      "ARRANGED BY SAMMY NESTICO\n1st Oboe",
      new Set(["arranged by sammy nestico"]),
    )
    expect(result).toBe("1st Oboe")
  })

  it("preserves blank lines", () => {
    const result = stripBoilerplateLines(
      "header\n\nbody",
      new Set(["different boilerplate"]),
    )
    expect(result).toBe("header\n\nbody")
  })
})
