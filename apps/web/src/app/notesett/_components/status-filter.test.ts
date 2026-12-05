import { describe, expect, it } from "vitest"
import { filterChips, matchesFilter, parseStatusFilter, restoredFilter, type FilterEntry } from "./status-filter"

const entries: Record<string, FilterEntry> = {
  a: { review: true, status: "voices_complete" },
  b: { review: false, status: "voices_complete" },
  c: { review: false, status: "voices_complete" },
  d: { review: false, status: "missing_voices" },
  e: { review: false, status: "synced" },
}
const all = Object.keys(entries)

describe("matchesFilter", () => {
  it("shows everything under Alle, and an unknown id under any filter", () => {
    expect(all.every((id) => matchesFilter(entries[id], "all"))).toBe(true)
    expect(matchesFilter(undefined, "synced")).toBe(true)
  })

  it("shows a review set only under Trenger tilsyn, not under its stage", () => {
    expect(matchesFilter(entries.a, "review")).toBe(true)
    expect(matchesFilter(entries.a, "voices_complete")).toBe(false)
    expect(matchesFilter(entries.b, "voices_complete")).toBe(true)
    expect(matchesFilter(entries.b, "review")).toBe(false)
  })
})

describe("filterChips", () => {
  it("counts each stage in workflow order, after Alle and Trenger tilsyn, and skips empty stages", () => {
    expect(filterChips(entries, all, "all").map((c) => [c.label, c.count])).toEqual([
      ["Alle", 5],
      ["Trenger tilsyn", 1],
      ["Mangler stemmer", 1],
      ["Klar til godkjenning", 2],
      ["Publisert", 1],
    ])
  })

  it("counts only what the search lets through, and keeps the picked chip at zero", () => {
    expect(filterChips(entries, ["b", "e"], "missing_voices").map((c) => [c.key, c.count])).toEqual([
      ["all", 2],
      ["missing_voices", 0],
      ["voices_complete", 1],
      ["synced", 1],
    ])
  })

  it("gives review its amber and a stage its own colour", () => {
    const chips = filterChips(entries, all, "all")
    expect(chips.find((c) => c.key === "review")?.color).toBe("amber")
    expect(chips.find((c) => c.key === "missing_voices")?.color).toBe("orange")
  })
})

describe("parseStatusFilter and restoredFilter", () => {
  it("reads back a known filter and turns anything else into all", () => {
    expect(parseStatusFilter("review")).toBe("review")
    expect(parseStatusFilter("synced")).toBe("synced")
    expect(parseStatusFilter("nope")).toBe("all")
    expect(parseStatusFilter(null)).toBe("all")
  })

  it("keeps a saved filter only while some set is at that stage", () => {
    expect(restoredFilter(entries, "missing_voices")).toBe("missing_voices")
    expect(restoredFilter(entries, "approved")).toBe("all")
  })
})
