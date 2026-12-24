import { describe, it, expect } from "vitest"
import { executePieceClusterStage, type PieceClusterPageInput } from "./piece-cluster-stage.js"
import {
  christmasSuite,
  concat,
  fakeHash,
  highlandCathedral,
  lochLomond,
  rescanHash,
  untitledParts,
  withRescans,
  withScore,
  withSecondPages,
} from "./fixtures/piece-sets.js"

function ids(pages: PieceClusterPageInput[]): string[] {
  return pages.map((p) => p.fileId)
}

describe("executePieceClusterStage", () => {
  it("returns no pieces for an empty or tiny set", () => {
    expect(executePieceClusterStage({ pages: [] }).pieces).toEqual([])
    expect(executePieceClusterStage({ pages: lochLomond().pages.slice(0, 5) }).pieces).toEqual([])
  })

  it("does not split off unnumbered continuations with numbered expression marks", () => {
    const first = lochLomond().pages.slice(2, 5)
    const second = first.map((page) => ({
      ...page,
      sortOrder: page.sortOrder + first.length,
      fileId: page.fileId + "-second",
      imageHash: fakeHash(page.fileId + "-second"),
      title: "70 Nydelig",
      arrangers: [],
      ocrText: "70 Nydelig",
    }))
    expect(executePieceClusterStage({ pages: [...first, ...second] }).pieces).toEqual([])
  })

  it("splits two sets scanned as one PDF into their pieces", () => {
    const first = lochLomond("ll", 0)
    const second = highlandCathedral("hc", first.pages.length)
    const out = executePieceClusterStage({ pages: concat(first, second) })

    expect(out.pieces).toHaveLength(2)
    expect(out.pieces[0].fileIds).toEqual(ids(first.pages))
    expect(out.pieces[1].fileIds).toEqual(ids(second.pages))
    expect(out.pieces[0].titleGuess).toBe("Loch Lomond")
    expect(out.pieces[1].titleGuess).toBe("Highland Cathedral")
    expect(out.pieces.every((p) => p.confidence >= 0.65)).toBe(true)

    expect(out.boundaries).toHaveLength(1)
    expect(out.boundaries[0].afterFileId).toBe(first.pages[first.pages.length - 1].fileId)
    const evidence = out.boundaries[0].evidence
    expect(evidence.title).toBeGreaterThan(0)
    expect(evidence.cover).toBeGreaterThan(0)
    expect(evidence.collisions).toBeGreaterThan(0)
    expect(evidence.arrangers).toBeGreaterThan(0)
    expect(evidence.footer).toBeGreaterThan(0)
    expect(evidence.restart).toBeGreaterThan(0)
  })

  it("does not depend on the order the pages are given in", () => {
    const first = lochLomond("ll", 0)
    const second = highlandCathedral("hc", first.pages.length)
    const shuffled = concat(second, first).reverse()
    const out = executePieceClusterStage({ pages: shuffled })
    expect(out.pieces.map((p) => p.fileIds)).toEqual([ids(first.pages), ids(second.pages)])
  })

  it("finds three pieces", () => {
    const a = lochLomond("a", 0)
    const b = highlandCathedral("b", a.pages.length)
    const c = lochLomond("c", a.pages.length + b.pages.length)
    const out = executePieceClusterStage({ pages: concat(a, b, c) })
    expect(out.pieces.map((p) => p.fileIds.length)).toEqual([14, 11, 14])
  })

  it("splits bare part pages on recurring voices and a footer of their own", () => {
    // No cover, no title on any page: the second "Flute", "Oboe", ... on
    // different sheets with a credit of their own, each half with its own
    // copyright line, and score order starting over at the second flute.
    const first = untitledParts("a", 0)
    const second = untitledParts("b", first.pages.length, undefined, "Michael Korb")
    const out = executePieceClusterStage({ pages: concat(first, second) })
    expect(out.pieces.map((p) => p.fileIds)).toEqual([ids(first.pages), ids(second.pages)])
    expect(out.pieces[0].titleGuess).toBe("")
  })

  it.each(["left", "right"])("does not let a lone %s cover supply title evidence", (side) => {
    const first = lochLomond("a", 0)
    const second = highlandCathedral("b", first.pages.length)
    const pages = concat(first, second).map((page) => ({
      ...page,
      title: (page.sortOrder < first.pages.length ? "left" : "right") === side && page.pageType !== "cover"
        ? ""
        : page.title,
      arrangers: [],
      slot: null,
      ocrText: "",
    }))
    expect(executePieceClusterStage({ pages }).pieces).toEqual([])
  })

  it("recognizes uncredited covers when other pages confirm both titles", () => {
    const first = lochLomond("a", 0)
    const second = highlandCathedral("b", first.pages.length)
    const pages = concat(first, second).map((page) => ({ ...page, arrangers: [], slot: null, ocrText: "" }))
    expect(executePieceClusterStage({ pages }).pieces.map((p) => p.fileIds)).toEqual([ids(first.pages), ids(second.pages)])
  })

  it("keeps a suite with several movements per page as one piece", () => {
    const out = executePieceClusterStage({ pages: christmasSuite().pages })
    expect(out.pieces).toEqual([])
  })

  it("keeps a set with its full score as one piece, whatever the score's inner pages read as titles", () => {
    // Sòlas ané and Mambo in production (2026-11-17): page 1 of the score
    // reads the title, every other score page a line of notation ("o mip",
    // "20 mf"), and each repeats its staff labels like a footer. Both sets
    // were offered three or four pieces.
    expect(executePieceClusterStage({ pages: withScore(lochLomond()).pages }).pieces).toEqual([])
    expect(executePieceClusterStage({ pages: withScore(highlandCathedral(), 20).pages }).pieces).toEqual([])
  })

  it("keeps a score whose first page reads no title either as one piece with its parts", () => {
    const set = withScore(lochLomond())
    const pages = set.pages.map((page) => (page.fileId === "ll-score-1" ? { ...page, title: "ouk" } : page))
    expect(executePieceClusterStage({ pages }).pieces).toEqual([])
  })

  it("still splits two pieces that each bring their full score", () => {
    const first = withScore(lochLomond("ll", 0))
    const last = first.pages[first.pages.length - 1].sortOrder
    const second = withScore(highlandCathedral("hc", last + 1))
    const out = executePieceClusterStage({ pages: concat(first, second) })
    expect(out.pieces.map((p) => p.fileIds)).toEqual([ids(first.pages), ids(second.pages)])
    expect(out.pieces.map((p) => p.titleGuess)).toEqual(["Loch Lomond", "Highland Cathedral"])
  })

  it("keeps a set with rescans as one piece", () => {
    expect(executePieceClusterStage({ pages: withRescans(lochLomond()).pages }).pieces).toEqual([])
    // Even without any title to read: a rescan is the same sheet.
    expect(executePieceClusterStage({ pages: withRescans(untitledParts()).pages }).pieces).toEqual([])
  })

  it("keeps parts of two sheets each as one piece when no page number is read", () => {
    // Snow White Fantasy in production: no cover, every voice on two
    // sheets, page 2 printing neither title nor credit, and the first
    // pages' titles mostly unread or read with numbers around them or as
    // noise. The second sheets recur in the first sheets' slots, but a page
    // without a header may be page 2 of the same part.
    const titles = ["239 LOCH LOMOND 1 13", "", "Hvn.", "", "LOCH LOMOND - 13", ""]
    expect(executePieceClusterStage({ pages: withSecondPages(untitledParts(), titles).pages }).pieces).toEqual([])
    expect(executePieceClusterStage({ pages: withSecondPages(lochLomond()).pages }).pieces).toEqual([])
  })

  it("keeps parts scanned page by page as one piece when the page numbers are read", () => {
    // The Great Locomotive Chase in production: page 1 of every part, then
    // page 2 of every part, each page 2 with its number read, no title read
    // on any page 2 but OCR junk ("TTT"). Page 2 of a part is not a second
    // copy of it.
    const set = withSecondPages(lochLomond())
    const firsts = set.pages.filter((page) => !page.fileId.endsWith("-p2"))
    const last = firsts[firsts.length - 1].sortOrder
    const seconds = set.pages
      .filter((page) => page.fileId.endsWith("-p2"))
      .map((page, i) => ({ ...page, sortOrder: last + 1 + i, pageIndex: 2, title: i % 3 === 0 ? "TTT" : "" }))
    expect(executePieceClusterStage({ pages: [...firsts, ...seconds] }).pieces).toEqual([])
  })

  it("keeps a set whose real title is out-voted by noise on one side as one piece", () => {
    // Yuletide Festival in production: a second copy of the parts, no
    // cover, where a tempo marking or a stray word is the largest line on
    // most pages and the real title survives on one. The copies' credits
    // read in another case. The title read on both sides settles it.
    const first = lochLomond("a", 0)
    const copy = lochLomond("b", first.pages.length)
    const noise = ["56 Gently", "sim.", "Slowly with tender emotion", "Loch Lomond", "div."]
    const copyParts = copy.pages
      .filter((page) => page.pageType === "instrument")
      .map((page, i) => ({ ...page, title: noise[i % noise.length], arrangers: ["RALPH FORD"] }))
    expect(executePieceClusterStage({ pages: concat(first, { ...copy, pages: copyParts }) }).pieces).toEqual([])
  })

  it("keeps a set whose second scans sit next to the first ones as one piece", () => {
    const set = lochLomond()
    const pages = set.pages.flatMap((page, i) =>
      page.pageType === "instrument" && i % 2 === 0
        ? [page, { ...page, fileId: `${page.fileId}-b`, sortOrder: page.sortOrder, createdAtMs: 1, imageHash: rescanHash(page.imageHash ?? "") }]
        : [page],
    )
    expect(executePieceClusterStage({ pages }).pieces).toEqual([])
  })

  it("does not split a single work on isolated OCR titles and recurring staff labels", () => {
    const parts = lochLomond().pages.slice(0, 13).map((page, i) => ({
      ...page,
      title: i === 0 ? "Olal an" : "",
      arrangers: [],
      ocrText: "Alto Saxophone",
    }))
    const sheets = highlandCathedral("tail", parts.length).pages.slice(0, 3).map((page, i) => ({
      ...page,
      title: i === 0 ? "STower ade pee a pa" : "",
      arrangers: [],
      slot: null,
      ocrText: "Moderately slow",
    }))
    expect(executePieceClusterStage({ pages: [...parts, ...sheets] }).pieces).toEqual([])
  })

  it("does not cut on a stray part-page title", () => {
    // A tempo marking or a movement name read as the largest line on one
    // page, in a set that otherwise agrees on its title.
    const set = lochLomond()
    const pages = set.pages.map((page, i) => (i === 7 ? { ...page, title: "Amazing Grace" } : page))
    expect(executePieceClusterStage({ pages }).pieces).toEqual([])
  })

  it("is not fooled by a title change alone", () => {
    // Two titled halves, but the same voices never recur, one arranger, one
    // footer, and no cover: a change of title alone (a subtitle, a
    // movement) is not enough.
    const set = lochLomond()
    const pages = set.pages.map((page, i) =>
      i >= 8 ? { ...page, title: "Amazing Grace", pageType: page.pageType === "cover" ? null : page.pageType } : page,
    )
    expect(executePieceClusterStage({ pages }).pieces).toEqual([])
  })

  it("needs at least three pages in every piece", () => {
    const first = lochLomond("ll", 0)
    const tail = highlandCathedral("hc", first.pages.length)
    const pages = concat(first, { ...tail, pages: tail.pages.slice(0, 2) })
    expect(executePieceClusterStage({ pages }).pieces).toEqual([])
  })

  it("puts a short run of pages with the neighbour it is least separated from", () => {
    // The second piece's cover and overview carry no readable text, so the
    // title cut lands two pages after the real boundary. The two pages must
    // follow the second piece, not the first.
    const first = lochLomond("ll", 0)
    const second = lochLomond("hc", first.pages.length)
    const blank = (page: PieceClusterPageInput): PieceClusterPageInput => ({
      ...page,
      title: "",
      arrangers: [],
      ocrText: "",
      imageHash: fakeHash(`${page.fileId}-blank`),
    })
    const secondPages = second.pages.map((page, i) =>
      i < 2 ? blank(page) : { ...page, title: "Highland Cathedral", arrangers: ["Michael Korb"], ocrText: page.ocrText.replace(/Loch Lomond/g, "Highland Cathedral").replace("Ralph Ford", "Michael Korb").replace("© 2003 Belwin-Mills Publishing Corp.", "Copyright 1992 Edition Roma") },
    )
    const out = executePieceClusterStage({ pages: concat(first, { ...second, pages: secondPages }) })
    expect(out.pieces.map((p) => p.fileIds)).toEqual([ids(first.pages), ids(secondPages)])
  })
})
