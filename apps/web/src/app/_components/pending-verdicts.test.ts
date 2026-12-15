import { describe, expect, it } from "vitest"
import {
  addPendingVerdicts,
  applyPendingVerdicts,
  prunePendingVerdicts,
  settlePendingVerdicts,
  type PendingVerdicts,
} from "./pending-verdicts"

const page = (id: string, approved = false) => ({
  id,
  ignoredAt: null,
  rescanRequestedAt: null,
  pageApprovedAt: approved ? "2026-12-15T10:00:00.000Z" : null,
})

describe("applyPendingVerdicts", () => {
  it("shows a pending approval on the page", () => {
    const pending = addPendingVerdicts(new Map(), new Map([["a", "approved"]]))
    const [a, b] = applyPendingVerdicts([page("a"), page("b")], pending)
    expect(a.pageApprovedAt).not.toBeNull()
    expect(b.pageApprovedAt).toBeNull()
  })

  it("clears an approval taken away", () => {
    const pending = addPendingVerdicts(new Map(), new Map([["a", null]]))
    const [a] = applyPendingVerdicts([page("a", true)], pending)
    expect(a.pageApprovedAt).toBeNull()
  })

  it("keeps the same objects when nothing is pending or nothing changes", () => {
    const pages = [page("a", true)]
    expect(applyPendingVerdicts(pages, new Map())).toBe(pages)
    const pending = addPendingVerdicts(new Map(), new Map([["a", "approved"]]))
    expect(applyPendingVerdicts(pages, pending)[0]).toBe(pages[0])
  })
})

describe("prunePendingVerdicts", () => {
  it("keeps an entry the server does not have yet", () => {
    const pending = addPendingVerdicts(new Map(), new Map([["a", "approved"]]))
    expect(prunePendingVerdicts(pending, [page("a")])).toBe(pending)
  })

  it("drops an entry once the server agrees", () => {
    const pending = addPendingVerdicts(new Map(), new Map([["a", "approved"]]))
    expect(prunePendingVerdicts(pending, [page("a", true)]).size).toBe(0)
  })

  it("drops a settled entry and one whose page is gone", () => {
    let pending: PendingVerdicts = addPendingVerdicts(
      new Map(),
      new Map([
        ["a", "approved"],
        ["gone", "approved"],
      ]),
    )
    pending = settlePendingVerdicts(pending, ["a"], false)
    expect(prunePendingVerdicts(pending, [page("a")]).size).toBe(0)
  })
})

describe("settlePendingVerdicts", () => {
  it("drops the verdicts of a failed save at once", () => {
    const pending = addPendingVerdicts(
      new Map(),
      new Map([
        ["a", "approved"],
        ["b", null],
      ]),
    )
    const next = settlePendingVerdicts(pending, ["a", "b"], true)
    expect(next.size).toBe(0)
  })

  it("marks a saved verdict settled and keeps showing it", () => {
    const pending = addPendingVerdicts(new Map(), new Map([["a", "approved"]]))
    const next = settlePendingVerdicts(pending, ["a"], false)
    expect(next.get("a")).toEqual({ verdict: "approved", settled: true })
  })

  it("leaves the map alone for ids it does not hold", () => {
    const pending = addPendingVerdicts(new Map(), new Map([["a", "approved"]]))
    expect(settlePendingVerdicts(pending, ["x"], true)).toBe(pending)
  })
})
