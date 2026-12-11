import { describe, expect, it } from "vitest"
import { applyFlexParts, type FlexReading } from "./flex-parts.js"

const page = (fileId: string, instrument: string, over: { key?: string; voice?: number; pageType?: string | null } = {}) => ({
  fileId,
  instrument,
  key: "",
  voice: 1,
  pageType: "instrument" as string | null,
  ...over,
})
const read = (readings: Record<string, FlexReading>) => new Map(Object.entries(readings))
const partsOf = (result: ReturnType<typeof applyFlexParts>) =>
  Object.fromEntries(result.pages.map((p) => [p.fileId, p.part]))

describe("applyFlexParts", () => {
  it("keeps two parts for one instrument apart", () => {
    const result = applyFlexParts(
      [page("a", "horn", { key: "F" }), page("b", "horn", { key: "F" }), page("c", "horn", { key: "F" })],
      read({ a: { part: "3" }, b: { part: "4" }, c: { part: "super" } }),
    )
    expect(partsOf(result)).toEqual({ a: "3", b: "4", c: "super" })
    expect(result.partCount).toBe(4)
  })

  it("gives a later page with no number the part of its voice", () => {
    const pages = [page("a", "flute"), page("a2", "flute"), page("b", "tuba"), page("b2", "tuba", { key: "Eb" })]
    const result = applyFlexParts(pages, read({ a: { part: "1" }, b: { part: "5" } }))
    expect(partsOf(result)).toEqual({ a: "1", a2: "1", b: "5", b2: undefined })
  })

  it("does not guess when the voice has two parts", () => {
    const result = applyFlexParts(
      [page("a", "horn"), page("b", "horn"), page("later", "horn")],
      read({ a: { part: "3" }, b: { part: "4" } }),
    )
    expect(partsOf(result).later).toBeUndefined()
  })

  it("counts the parts a score or an info sheet names", () => {
    const result = applyFlexParts(
      [page("a", "flute"), page("score", "", { pageType: "score" })],
      read({ a: { part: "1" }, score: { partCount: 5 } }),
    )
    expect(result.partCount).toBe(5)
    expect(partsOf(result)).toEqual({ a: "1", score: undefined })
  })

  it("leaves a set alone when only one number is found, or few voices have one", () => {
    const one = applyFlexParts([page("a", "flute"), page("b", "tuba")], read({ a: { part: "3" } }))
    expect(one.partCount).toBeUndefined()
    expect(partsOf(one)).toEqual({ a: undefined, b: undefined })

    const names = ["flute", "oboe", "horn", "tuba", "timpani"]
    const few = applyFlexParts(names.map((n) => page(n, n)), read({ flute: { part: "3" }, oboe: { part: "4" } }))
    expect(few.partCount).toBeUndefined()
  })

  it("does not call a set flexible for its extras alone", () => {
    const result = applyFlexParts([page("a", "flute"), page("b", "horn")], read({ a: { part: "solo 1" }, b: { part: "super" } }))
    expect(result.partCount).toBeUndefined()
  })
})
