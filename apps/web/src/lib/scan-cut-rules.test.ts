import { describe, expect, it } from "vitest"
import { confirmedBatchScanCutPages, confirmedScanCut, confirmedScanCutPages, isScanCut } from "./scan-cut-rules.js"

const cut = (id: string, edge = "bottom") => ({ id, scanCut: { edge, gap: 0.01 } })
const whole = (id: string) => ({ id, scanCut: null })

describe("confirmedScanCutPages", () => {
  it("does not call one or two pages a wrong scan", () => {
    expect(confirmedScanCutPages([cut("a"), cut("b"), whole("c")])).toBe(0)
  })

  it("calls three on one edge a wrong scan", () => {
    expect(confirmedScanCutPages([cut("a"), cut("b"), cut("c"), whole("d")])).toBe(3)
  })

  it("does not add up different edges", () => {
    expect(confirmedScanCutPages([cut("a", "top"), cut("b", "left"), cut("c", "bottom")])).toBe(0)
  })

  it("ignores a few sheets against the frame in a long session", () => {
    const pages = Array.from({ length: 285 }, (_, i) => whole(`w${i}`))
    expect(confirmedScanCutPages([...pages, cut("a"), cut("b"), cut("c"), cut("d")])).toBe(0)
  })

  it("counts the voices cut from one sheet once", () => {
    const slice = (id: string) => ({ id, scanCut: { edge: "bottom", gap: 0.01, sheet: "parent" } })
    expect(confirmedScanCutPages([cut("parent"), slice("b"), slice("c")])).toBe(0)
  })

  it("reads what the real job looked like", () => {
    const pages = [
      ...Array.from({ length: 44 }, (_, i) => cut(`c${i}`)),
      ...Array.from({ length: 9 }, (_, i) => whole(`w${i}`)),
    ]
    expect(confirmedScanCutPages(pages)).toBe(44)
  })
})

describe("confirmedScanCut", () => {
  it("names the edge, so a cover printed to another edge can be left out", () => {
    const rows = [cut("a"), cut("b"), cut("c"), cut("d", "top")]
    expect(confirmedScanCut(rows)).toEqual({ edge: "bottom", pages: 3 })
  })
})

describe("confirmedBatchScanCutPages", () => {
  const file = (sourceId: string, cuts: number, total: number) =>
    Array.from({ length: total }, (_, i) => ({
      ...(i < cuts ? cut(`${sourceId}${i}`, "top") : whole(`${sourceId}${i}`)),
      sourceId,
      sourcePageNumber: i + 1,
    }))

  it("finds the badly cut files of a long session", () => {
    const rows = [...file("a", 33, 58), ...file("b", 39, 57), ...file("c", 23, 89), ...file("d", 0, 400)]
    expect(confirmedScanCutPages(rows)).toBe(0)
    expect(confirmedBatchScanCutPages(rows)).toBe(72)
  })

  it("leaves a short file with a few cut sheets alone", () => {
    expect(confirmedBatchScanCutPages([...file("a", 5, 10), ...file("b", 3, 4), ...file("c", 0, 200)])).toBe(0)
  })

  it("still judges the whole session first", () => {
    expect(confirmedBatchScanCutPages([...file("a", 3, 4), ...file("b", 1, 4)])).toBe(4)
  })
})

describe("isScanCut", () => {
  it("accepts only the stored shape", () => {
    expect(isScanCut({ edge: "top", gap: 0.01 })).toBe(true)
    expect(isScanCut({ edge: "middle", gap: 0.01 })).toBe(false)
    expect(isScanCut(null)).toBe(false)
  })
})
