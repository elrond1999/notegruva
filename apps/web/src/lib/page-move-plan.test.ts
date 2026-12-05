import { describe, it, expect } from "vitest"
import { planPageMove } from "./page-move-plan.js"

describe("planPageMove", () => {
  const pages = [
    { id: "a", duplicateOfId: null },
    { id: "a2", duplicateOfId: "a" },
    { id: "b", duplicateOfId: null },
    { id: "b2", duplicateOfId: "b" },
    { id: "c", duplicateOfId: null },
  ]

  it("moves the picked pages in set order", () => {
    expect(planPageMove(pages, new Set(["c", "b"]))).toEqual({
      movedIds: ["b", "b2", "c"],
      unlinkIds: [],
    })
  })

  it("takes a primary's duplicate children along, with their link intact", () => {
    const plan = planPageMove(pages, new Set(["a"]))
    expect(plan.movedIds).toEqual(["a", "a2"])
    expect(plan.unlinkIds).toEqual([])
  })

  it("cuts the link of a child picked without its primary", () => {
    const plan = planPageMove(pages, new Set(["a2"]))
    expect(plan.movedIds).toEqual(["a2"])
    expect(plan.unlinkIds).toEqual(["a2"])
  })

  it("ignores ids that are not in the set", () => {
    expect(planPageMove(pages, new Set(["zzz"]))).toEqual({ movedIds: [], unlinkIds: [] })
  })
})
