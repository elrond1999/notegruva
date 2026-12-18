import { describe, expect, it } from "vitest"
import {
  initialHighlight,
  matchesQuery,
  moveHighlight,
  pickerRows,
  reviewCandidates,
  type PickableSet,
} from "./note-set-picker-model"

const homeAlone: PickableSet = { id: "ha", title: "A Home Alone Christmas", arranger: ["Paul Lavender"] }
const homeFor: PickableSet = { id: "hf", title: "Home for Christmas", arranger: ["John Philip Hannevik"] }
const goddess: PickableSet = { id: "gf", title: "Goddess of Fire", arranger: null }
const sets = [homeAlone, homeFor, goddess]

const ids = (rows: ReturnType<typeof pickerRows>) => rows.map((r) => (r.kind === "new" ? "new" : r.set.id))

describe("matchesQuery", () => {
  it("finds every word in any order, in the title or the arranger", () => {
    expect(matchesQuery(homeAlone, "alone home")).toBe(true)
    expect(matchesQuery(homeAlone, "lavender HOME")).toBe(true)
    expect(matchesQuery(homeFor, "home alone")).toBe(false)
    expect(matchesQuery(goddess, "  ")).toBe(true)
  })
})

describe("pickerRows", () => {
  it("lists new, then the likely sets, then the rest, without the current set", () => {
    const rows = pickerRows(sets, { excludeId: "hf", candidateIds: ["gf"], query: "", withNew: true })
    expect(ids(rows)).toEqual(["new", "gf", "ha"])
  })

  it("filters on the search and keeps the new row", () => {
    const rows = pickerRows(sets, { excludeId: "", candidateIds: [], query: "home", withNew: true })
    expect(ids(rows)).toEqual(["new", "ha", "hf"])
  })
})

describe("initialHighlight", () => {
  it("starts on the first likely set", () => {
    const rows = pickerRows(sets, { excludeId: "", candidateIds: ["hf"], query: "", withNew: true })
    expect(initialHighlight(rows, "")).toBe(1)
  })

  it("starts on the first match of a search, never on new", () => {
    const rows = pickerRows(sets, { excludeId: "", candidateIds: [], query: "home", withNew: true })
    expect(initialHighlight(rows, "home")).toBe(1)
  })

  it("starts on nothing with no search and no likely set, or no match", () => {
    expect(initialHighlight(pickerRows(sets, { excludeId: "", candidateIds: [], query: "", withNew: true }), "")).toBe(
      null,
    )
    const none = pickerRows(sets, { excludeId: "", candidateIds: [], query: "zzz", withNew: true })
    expect(initialHighlight(none, "zzz")).toBe(null)
  })
})

describe("moveHighlight", () => {
  it("moves and stops at the ends", () => {
    expect(moveHighlight(3, 0, 1)).toBe(1)
    expect(moveHighlight(3, 2, 1)).toBe(2)
    expect(moveHighlight(3, 0, -1)).toBe(0)
  })

  it("goes to the first or the last row from none", () => {
    expect(moveHighlight(3, null, 1)).toBe(0)
    expect(moveHighlight(3, null, -1)).toBe(2)
    expect(moveHighlight(0, null, 1)).toBe(null)
  })
})

describe("reviewCandidates", () => {
  it("keeps the ranked order and drops sets that cannot take pages", () => {
    expect(reviewCandidates(sets, ["gf", "gone", "ha"]).map((s) => s.id)).toEqual(["gf", "ha"])
    expect(reviewCandidates(sets, [])).toEqual([])
  })
})

it("does not preselect one of two matching editions, even with a likely match", () => {
  const editions = [1, 2].map(n => ({...goddess, id: String(n), versionLabel: `Versjon ${n}`}))
  const rows = pickerRows(editions, { excludeId: "", candidateIds: ["1"], query: "fire", withNew: true })
  expect(initialHighlight(rows, "fire")).toBeNull()
  expect(matchesQuery(editions[1], "fire versjon 2")).toBe(true)
})

it("requires a choice when several different titles are suggested", () => {
  const rows = pickerRows(sets, { excludeId: "", candidateIds: ["hf", "ha"], query: "", withNew: false })
  expect(initialHighlight(rows, "")).toBeNull()
})
