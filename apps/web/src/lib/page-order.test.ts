import { describe, expect, it } from "vitest"
import { comparePagesInPart, isFirstPage, pageNumberOf, sortPagesInPart, type PageOrderHints } from "@/lib/page-order"
import type { PageEntry } from "@/app/_components/types"

type Analysis = NonNullable<PageEntry["analysis"]>

function page(
  id: string,
  sortOrder: number,
  pageOrder?: PageOrderHints,
  extra: { pageIndex?: number; letters?: string[] } = {},
): PageEntry {
  const analysis: Analysis = {
    orientation: 0,
    skewDeg: 0,
    isBlank: false,
    crop: { left: 0, top: 0, width: 1, height: 1 },
    ...(pageOrder ? { pageOrder } : {}),
    ...(extra.letters
      ? { rehearsalMarks: extra.letters.map((letter) => ({ letter, xFrac: 0, yFrac: 0, confidence: 1 })) }
      : {}),
  }
  return {
    id,
    name: id,
    jobId: "",
    cleanStatus: "done",
    activeStage: null,
    sortOrder,
    analysis,
    assignedInstrument: {
      name: "clarinet",
      key: "Bb",
      voice: 1,
      ...(extra.pageIndex !== undefined ? { pageIndex: extra.pageIndex } : {}),
    },
  }
}

const ids = (pages: PageEntry[]) => sortPagesInPart(pages).map((p) => p.id)

describe("sortPagesInPart", () => {
  it("puts the printed page number first, whatever the scan order", () => {
    // Clarinet 1 of "Themes from Jurassic Park": page 2 was scanned first.
    expect(ids([page("second", 903, { page: 2 }, { pageIndex: 2 }), page("first", 1303, { first: true })])).toEqual([
      "first",
      "second",
    ])
  })

  it("uses the printed number in the hints when the voice stores none (a hand-placed page)", () => {
    const second = page("second", 1, { page: 2 })
    expect(pageNumberOf(second)).toBe(2)
    expect(ids([second, page("first", 2)])).toEqual(["first", "second"])
  })

  it("puts the page with the credits or copyright line first when no number is printed", () => {
    expect(ids([page("other", 1), page("first", 2, { first: true })])).toEqual(["first", "other"])
  })

  it("orders by bar numbers when both pages have them", () => {
    expect(ids([page("p3", 1, { bar: 124 }), page("p2", 2, { bar: 80 }), page("p1", 3, { first: true, bar: 30 })])).toEqual([
      "p1",
      "p2",
      "p3",
    ])
    // One page without bar numbers: that pair falls through to scan order.
    expect(ids([page("a", 1, { bar: 124 }), page("b", 2)])).toEqual(["a", "b"])
  })

  it("then the lowest rehearsal letter, then scan order", () => {
    expect(ids([page("cd", 1, undefined, { letters: ["C", "D"] }), page("ab", 2, undefined, { letters: ["B", "A"] })])).toEqual([
      "ab",
      "cd",
    ])
    expect(ids([page("y", 2), page("x", 1)])).toEqual(["x", "y"])
  })

  it("keeps a person's order over everything the pages print", () => {
    const dragged = [
      page("second", 1, { page: 2, manual: true }, { pageIndex: 2 }),
      page("first", 2, { first: true, bar: 20, manual: true }),
    ]
    expect(ids(dragged)).toEqual(["second", "first"])
    // One dragged page puts the whole row on scan order.
    expect(ids([page("c", 3, { bar: 10 }), page("a", 1, { bar: 90, manual: true }), page("b", 2, { bar: 50 })])).toEqual([
      "a",
      "b",
      "c",
    ])
  })

  it("reads pages analyzed before the hints existed as before", () => {
    const old = [page("p2", 1, undefined, { pageIndex: 2 }), page("p1", 2)]
    expect(ids(old)).toEqual(["p1", "p2"])
    expect(comparePagesInPart(old[1], old[0])).toBeLessThan(0)
  })
})

describe("isFirstPage", () => {
  it("reads pageOrder.first from the stored clean analysis", () => {
    expect(isFirstPage({ isBlank: false, pageOrder: { first: true, bar: 1 } })).toBe(true)
    expect(isFirstPage({ pageOrder: { page: 2, bar: 78 } })).toBe(false)
    expect(isFirstPage({ isBlank: false })).toBe(false)
    expect(isFirstPage(null)).toBe(false)
    expect(isFirstPage("first")).toBe(false)
  })
})
