import { describe, expect, it } from "vitest"
import { isFirstPage, isSongBookVoice, pageNumberOf, sortPagesInPart, type PageOrderHints } from "@/lib/page-order"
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
  })

  it("gives one order whatever order the pages come in", () => {
    // Compared two pages at a time these went in a circle: A before C by bar
    // number, C before B and B before A by letter.
    const a = page("A", 1, { bar: 10 }, { letters: ["C"] })
    const b = page("B", 2, undefined, { letters: ["B"] })
    const c = page("C", 3, { bar: 50 }, { letters: ["A"] })
    const orders = [
      [a, b, c],
      [a, c, b],
      [b, a, c],
      [b, c, a],
      [c, a, b],
      [c, b, a],
    ].map((pages) => ids(pages).join())
    expect(new Set(orders)).toEqual(new Set(["A,B,C"]))
  })

  it("sorts the pages with a bar number among the places they hold, and leaves the others there", () => {
    // B has no bar number and keeps the second place the scan order gives it.
    expect(ids([page("late", 1, { bar: 120 }), page("B", 2), page("early", 3, { bar: 40 })])).toEqual([
      "early",
      "B",
      "late",
    ])
  })
})

describe("sortPagesInPart in a song book", () => {
  // Every page of "18 Christmas Songs" starts a song with its credits, so
  // every page is a first page, and the only numbers in the music were tempo
  // marks: the pages were sorted by tempo.
  const song = (id: string, sortOrder: number, songs: number[], tempo?: number) =>
    page(id, sortOrder, { songs, first: true, ...(tempo !== undefined ? { bar: tempo } : {}) })

  it("orders a voice by the lowest song number on each page", () => {
    const scanned = [song("s1", 1, [1, 2], 108), song("s3", 2, [3, 4], 72), song("s5", 3, [5], 96), song("s6", 4, [6, 7], 60)]
    expect(ids(scanned)).toEqual(["s1", "s3", "s5", "s6"])
    // A page from a later upload still goes in by its number.
    expect(ids([song("s7", 1, [7, 8, 9]), song("s10", 2, [10, 11, 12]), song("s4", 3, [4, 5, 6])])).toEqual([
      "s4",
      "s7",
      "s10",
    ])
  })

  it("needs three pages that start with three different numbers", () => {
    // Two numbered pages: the numbers say nothing, the bar numbers order them.
    expect(ids([page("b", 1, { songs: [1], bar: 90 }), page("a", 2, { songs: [2], bar: 20 })])).toEqual(["a", "b"])
    expect(isSongBookVoice([song("x", 1, [2]), song("y", 2, [3])])).toBe(false)
    expect(isSongBookVoice([song("x", 1, [2]), song("y", 2, [2, 3]), song("z", 3, [4])])).toBe(false)
    expect(isSongBookVoice([song("x", 1, [2]), song("y", 2, [3]), song("z", 3, [4])])).toBe(true)
  })

  it("keeps a page with no song number after the page scanned before it", () => {
    // The end of song 2 runs over the page turn: no heading, no credits.
    const pages = [song("s3", 1, [3]), song("s1", 2, [1]), song("s2", 3, [2]), page("end-of-2", 4), song("s4", 5, [4])]
    expect(ids(pages)).toEqual(["s1", "s2", "end-of-2", "s3", "s4"])
  })

  it("lets a printed page number and a dragged order win over the song numbers", () => {
    const numbered = [
      page("p2", 1, { page: 2, songs: [1] }, { pageIndex: 2 }),
      song("p1", 2, [5]),
      page("p3", 3, { page: 3, songs: [3] }, { pageIndex: 3 }),
    ]
    expect(ids(numbered)).toEqual(["p1", "p2", "p3"])
    const dragged = [song("s3", 1, [3]), { ...song("s1", 2, [1]) }, song("s2", 3, [2])]
    const manual = dragged.map((p) => ({
      ...p,
      analysis: p.analysis && { ...p.analysis, pageOrder: { ...p.analysis.pageOrder, manual: true } },
    }))
    expect(ids(manual)).toEqual(["s3", "s1", "s2"])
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
