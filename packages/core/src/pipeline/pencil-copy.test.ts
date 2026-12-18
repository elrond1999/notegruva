import { describe, expect, it } from "vitest"
import { PENCIL_MARGIN, preferCleanCopies } from "./pencil-copy.js"

const link = (fileId: string, duplicateOfId: string) => ({ fileId, duplicateOfId })
const pencil = (values: Record<string, number>) => (id: string) => values[id]
const always = () => true

describe("preferCleanCopies", () => {
  it("puts a clean copy in use over one written on, and the written-on one becomes its copy", () => {
    const { duplicates, replaced } = preferCleanCopies([link("clean", "marked")], {
      pencilOf: pencil({ marked: 661, clean: 0 }),
      sameRank: always,
    })
    expect(duplicates).toEqual([link("marked", "clean")])
    expect(replaced).toEqual(new Map([["clean", "marked"]]))
  })

  it("leaves the copy in use when the other carries less pencil by less than the margin", () => {
    const { duplicates, replaced } = preferCleanCopies([link("b", "a")], {
      pencilOf: pencil({ a: PENCIL_MARGIN - 1, b: 0 }),
      sameRank: always,
    })
    expect(duplicates).toEqual([link("b", "a")])
    expect(replaced.size).toBe(0)
  })

  it("picks the cleanest of several copies and points every copy at it", () => {
    const { duplicates } = preferCleanCopies([link("b", "a"), link("c", "a"), link("d", "a")], {
      pencilOf: pencil({ a: 12539, b: 728, c: 0, d: 1051 }),
      sameRank: always,
    })
    expect(duplicates).toEqual([link("b", "c"), link("a", "c"), link("d", "c")])
  })

  it("does not let a copy that ranks lower before this key take the place", () => {
    const { replaced } = preferCleanCopies([link("cut", "marked")], {
      pencilOf: pencil({ marked: 2000, cut: 0 }),
      sameRank: (inUse, candidate) => !(inUse === "marked" && candidate === "cut"),
    })
    expect(replaced.size).toBe(0)
  })

  it("leaves a page a person marked alone, and copies that were not measured out", () => {
    const keep = preferCleanCopies([link("clean", "marked")], {
      pencilOf: pencil({ marked: 2000, clean: 0 }),
      sameRank: always,
      keep: (id) => id === "marked",
    })
    expect(keep.replaced.size).toBe(0)
    const unmeasured = preferCleanCopies([link("clean", "marked")], {
      pencilOf: pencil({ clean: 0 }),
      sameRank: always,
    })
    expect(unmeasured.replaced.size).toBe(0)
  })
})
