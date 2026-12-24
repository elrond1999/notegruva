import { describe, expect, it } from "vitest"
import type { PageEntry } from "@/app/_components/types"
import { mergeSetPages, pagesWithResult } from "./set-pages-model"

const page = (id: string, over: Partial<PageEntry> = {}): PageEntry => ({
  id,
  name: `${id}.png`,
  jobId: "",
  cleanStatus: "done",
  activeStage: null,
  ...over,
})

describe("mergeSetPages", () => {
  const all = new Set(["a", "b"])

  it("shows a page that is read again as the last analysis left it", () => {
    const server = [page("a", { pageCategory: "instrument", sortOrder: 0 }), page("b", { sortOrder: 1 })]
    // What "Kjør OCR + analyse på nytt" puts in the tab's list: a bare entry.
    const { pages, readAgain } = mergeSetPages(server, [page("a", { cleanStatus: "cleaning", activeStage: "clean" })], all)
    expect(pages).toEqual(server)
    expect([...readAgain]).toEqual(["a"])
  })

  it("does the same when the server says it is being read", () => {
    const { pages, readAgain } = mergeSetPages([page("a", { cleanStatus: "queued" })], [], all)
    expect(pages[0].cleanStatus).toBe("done")
    expect(readAgain.has("a")).toBe(true)
  })

  it("keeps the server's order and values, with what the tab saw since on top", () => {
    const server = [page("a", { cleanStatus: "queued", sortOrder: 0 }), page("b", { sortOrder: 1 })]
    const { pages, readAgain } = mergeSetPages(server, [page("a", { pageCategory: "cover" })], new Set())
    expect(pages.map((p) => p.id)).toEqual(["a", "b"])
    expect(pages[0]).toMatchObject({ cleanStatus: "done", sortOrder: 0, pageCategory: "cover" })
    expect(readAgain.size).toBe(0)
  })

  it("shows the progress of a page with no result yet, and puts this tab's uploads last", () => {
    const { pages, readAgain } = mergeSetPages(
      [page("a", { cleanStatus: "queued" })],
      [page("tmp-1", { cleanStatus: "queued" }), page("a", { cleanStatus: "cleaning", activeStage: "extract" })],
      new Set(),
    )
    expect(pages.map((p) => [p.id, p.cleanStatus])).toEqual([["a", "cleaning"], ["tmp-1", "queued"]])
    expect(readAgain.size).toBe(0)
  })
})

describe("pagesWithResult", () => {
  const pages = [
    page("old"),
    page("new"),
    page("placed", { assignedInstrumentSource: "manual" }),
    page("cover", { pageCategorySource: "manual" }),
  ]
  const isNew = (p: PageEntry) => p.id !== "old"

  it("leaves out pages no analysis has placed yet, unless a person did", () => {
    expect(pagesWithResult(pages, { analyzing: true, isNew }).map((p) => p.id)).toEqual(["old", "placed", "cover"])
  })

  it("has every page once the set is analyzed", () => {
    expect(pagesWithResult(pages, { analyzing: false, isNew })).toHaveLength(4)
  })
})
