import { describe, expect, it } from "vitest"
import { groupRescanPages, rescanPagesText, type RescanSourcePage } from "./rescan-list.js"

const at = new Date("2026-10-31T10:00:00Z")

function page(over: Partial<RescanSourcePage> & { id: string }): RescanSourcePage {
  return {
    noteSetId: "set-a",
    noteSetTitle: "Loch Lomond",
    pageCategory: "instrument",
    assignedInstrument: { name: "Horn", key: "F", voice: 2 },
    sortOrder: 0,
    updatedAt: null,
    rescanRequestedAt: null,
    rescanRequestedBy: null,
    ...over,
  }
}

describe("groupRescanPages", () => {
  it("gives one line per voice with only its flagged pages, and the voice's page count", () => {
    const sets = groupRescanPages([
      page({ id: "h1", sortOrder: 1 }),
      page({ id: "h2", sortOrder: 2, rescanRequestedAt: at, rescanRequestedBy: "a@b.no" }),
      page({ id: "t1", sortOrder: 3, assignedInstrument: { name: "Tuba", key: "", voice: 1 } }),
    ])
    expect(sets).toHaveLength(1)
    expect(sets[0]?.voices).toEqual([
      {
        key: "voice:Horn|F|2|",
        label: "Horn 2 (F)",
        pages: [{ id: "h2", updatedAt: null }],
        totalPages: 2,
        requestedAt: at,
        requestedBy: "a@b.no",
      },
    ])
  })

  it("leaves out sets with nothing flagged and sorts the rest by title, untitled last", () => {
    const sets = groupRescanPages([
      page({ id: "x", noteSetId: "s1", noteSetTitle: null, rescanRequestedAt: at }),
      page({ id: "y", noteSetId: "s2", noteSetTitle: "Ærlig talt", rescanRequestedAt: at }),
      page({ id: "z", noteSetId: "s3", noteSetTitle: "Abba", rescanRequestedAt: at }),
      page({ id: "w", noteSetId: "s4", noteSetTitle: "Calm" }),
    ])
    expect(sets.map((s) => s.noteSetId)).toEqual(["s3", "s2", "s1"])
  })

  it("adds the clef only where two voices share a name", () => {
    const sets = groupRescanPages([
      page({ id: "a", assignedInstrument: { name: "Euphonium", key: "", voice: 1, clef: "bass" }, rescanRequestedAt: at }),
      page({ id: "b", assignedInstrument: { name: "Euphonium", key: "", voice: 1, clef: "treble" }, rescanRequestedAt: at }),
      page({ id: "c", assignedInstrument: { name: "Tuba", key: "", voice: 1, clef: "bass" }, rescanRequestedAt: at }),
    ])
    expect(sets[0]?.voices.map((v) => v.label)).toEqual(["Euphonium (BC)", "Euphonium (TC)", "Tuba"])
  })

  it("names pages that are in no voice by what they are", () => {
    const sets = groupRescanPages([
      page({ id: "o", pageCategory: "overview", assignedInstrument: null, rescanRequestedAt: at }),
      page({ id: "s", pageCategory: "score", assignedInstrument: null, rescanRequestedAt: at }),
      page({ id: "u", pageCategory: null, assignedInstrument: null, rescanRequestedAt: at }),
    ])
    expect(sets[0]?.voices.map((v) => v.label)).toEqual(["Oversikt", "Partitur", "Uten stemme"])
  })
})

describe("rescanPagesText", () => {
  it("says how much of the voice to scan", () => {
    expect(rescanPagesText(1, 1)).toBe("1 side")
    expect(rescanPagesText(3, 3)).toBe("Alle 3 sider")
    expect(rescanPagesText(1, 3)).toBe("1 av 3 sider")
  })
})
