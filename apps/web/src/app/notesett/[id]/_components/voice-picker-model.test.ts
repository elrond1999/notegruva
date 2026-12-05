import { describe, expect, it } from "vitest"
import type { PageEntry } from "@/app/_components/types"
import {
  filterPickerGroups,
  otherInstrumentOf,
  otherPickerGroups,
  pickerGroups,
  pickerVoiceStatus,
  type PickerGroup,
} from "./voice-picker-model.js"
import type { UsualVoice } from "@/lib/usual-voices"
import { computeVoiceValidationSummary, type ExpectedInstrument } from "./voice-validation-summary.js"

const expected: ExpectedInstrument[] = [
  { name: "tuba", key: "", voice: 1, raw: "Tuba", source: "overview" },
  { name: "clarinet", key: "Bb", voice: 2, raw: "2nd Bb Clarinet", source: "overview" },
  { name: "clarinet", key: "Bb", voice: 1, raw: "1st Bb Clarinet", source: "overview" },
  { name: "vocal", key: "", voice: 1, raw: "Opt. SATB Choir", source: "overview" },
  { name: "bass line reinforcement", key: "", voice: 1, label: "Bass Line Reinforcement", group: "tuba-bass", source: "manual" },
]

function page(id: string, name: string, voice: number): PageEntry {
  return {
    id,
    name: id,
    jobId: "test",
    cleanStatus: "done",
    activeStage: null,
    pageCategory: "instrument",
    assignedInstrument: { name, key: name === "clarinet" ? "Bb" : "", voice, pageIndex: 1 },
  }
}

function groupsFor(pages: PageEntry[]): PickerGroup[] {
  return pickerGroups(computeVoiceValidationSummary(expected, pages).sections, (row) => row.label)
}

const voices = (groups: PickerGroup[]) => groups.flatMap((g) => g.voices)

describe("pickerGroups", () => {
  it("lists every voice of the set, also the ones with no pages", () => {
    const all = voices(groupsFor([page("p1", "clarinet", 1)]))
    expect(all).toHaveLength(5)
    expect(all.filter((v) => v.pageCount === 0)).toHaveLength(4)
  })

  it("says why an empty voice is empty", () => {
    const all = voices(groupsFor([page("p1", "clarinet", 1)]))
    const kinds = all.map((v) => v.empty)
    expect(kinds.filter((k) => k === null)).toHaveLength(1)
    expect(kinds.filter((k) => k === "missing")).toHaveLength(2)
    expect(kinds.filter((k) => k === "optional")).toHaveLength(1)
    expect(kinds.filter((k) => k === "manual")).toHaveLength(1)
  })

  it("keeps every voice in its place when a page is put on a missing one", () => {
    const before = voices(groupsFor([page("p1", "clarinet", 1)])).map((v) => v.rowKey)
    const after = voices(groupsFor([page("p1", "clarinet", 1), page("p2", "clarinet", 2), page("p3", "tuba", 1)])).map(
      (v) => v.rowKey,
    )
    expect(after).toEqual(before)
  })

  it("orders a family's voices by number", () => {
    const clarinets = groupsFor([page("p2", "clarinet", 2)]).find((g) => g.voices.some((v) => v.pageCount === 1))
    expect(clarinets?.voices.map((v) => v.pageCount)).toEqual([0, 1])
  })
})

describe("filterPickerGroups", () => {
  const groups: PickerGroup[] = [
    {
      key: "klarinett",
      displayName: "Klarinett",
      voices: [
        { rowKey: "c1", heading: "1st Bb Clarinet", pageCount: 2, empty: null, aliases: "clarinet klarinett", other: null },
        { rowKey: "c2", heading: "2nd Bb Clarinet", pageCount: 0, empty: "missing", aliases: "clarinet klarinett", other: null },
      ],
    },
    {
      key: "slagverk",
      displayName: "Slagverk",
      voices: [{ rowKey: "t", heading: "Timpani", pageCount: 1, empty: null, aliases: "timpani pauker", other: null }],
    },
  ]

  it("keeps everything for an empty search", () => {
    expect(filterPickerGroups(groups, "  ")).toEqual(groups)
  })

  it("finds a voice by a part of its name, whatever the case", () => {
    expect(voices(filterPickerGroups(groups, "TIMP")).map((v) => v.rowKey)).toEqual(["t"])
  })

  it("finds a family's voices by the family's Norwegian name", () => {
    expect(voices(filterPickerGroups(groups, "klarinett")).map((v) => v.rowKey)).toEqual(["c1", "c2"])
  })

  it("finds a voice by a spelling the parser knows for it", () => {
    expect(voices(filterPickerGroups(groups, "pauker")).map((v) => v.rowKey)).toEqual(["t"])
  })

  it("needs every typed word", () => {
    expect(voices(filterPickerGroups(groups, "clarinet 2nd")).map((v) => v.rowKey)).toEqual(["c2"])
    expect(filterPickerGroups(groups, "clarinet tuba")).toEqual([])
  })
})

describe("pickerVoiceStatus", () => {
  const voice = { rowKey: "x", heading: "Tuba", pageCount: 1, empty: null, aliases: "tuba", other: null } as const

  it("counts the pages", () => {
    expect(pickerVoiceStatus(voice, false)).toBe("1 side")
    expect(pickerVoiceStatus({ ...voice, pageCount: 3 }, false)).toBe("3 sider")
  })

  it("names an empty voice the way the voice table does", () => {
    expect(pickerVoiceStatus({ ...voice, pageCount: 0, empty: "missing" }, false)).toBe("Mangler")
    expect(pickerVoiceStatus({ ...voice, pageCount: 0, empty: "optional" }, false)).toBe("Valgfri")
    expect(pickerVoiceStatus({ ...voice, pageCount: 0, empty: "manual" }, false)).toBe("Ingen sider")
  })

  it("marks the voice the page is on", () => {
    expect(pickerVoiceStatus(voice, true)).toBe("Her nå")
  })

  it("says how many sets have a voice the set lacks", () => {
    const instrument = { name: "bells", key: "", voice: 1 }
    expect(pickerVoiceStatus({ ...voice, other: { instrument, sets: 27, listed: true } }, false)).toBe("I 27 sett")
    expect(pickerVoiceStatus({ ...voice, other: { instrument, sets: null, listed: true } }, false)).toBe("Ny stemme")
  })
})

// "A Snowy Christmas Day" (Store Bergan, 2026-12-01): the overview lists Oboe
// and Bells, one sheet "Oboe-Bells" covers both, so neither has a row, and a
// handwritten "Klokkespill" page had no voice to go to.
describe("otherPickerGroups", () => {
  const snowy: ExpectedInstrument[] = [
    { name: "clarinet", key: "Bb", voice: 1, raw: "Bb Clarinet I", source: "overview" },
    { name: "oboe", key: "", voice: 1, raw: "Oboe (opt.)", source: "overview" },
    { name: "bells", key: "", voice: 1, raw: "Bells (opt.)", source: "overview" },
    { name: "oboe+bells", key: "", voice: 1, label: "Oboe-Bells", source: "scan-only" },
  ]
  const shared: PageEntry = {
    ...page("ob", "oboe+bells", 1),
    assignedInstrument: { name: "oboe+bells", key: "", voice: 1, label: "Oboe-Bells", pageIndex: 1 },
  }
  const usual: UsualVoice[] = [
    { name: "clarinet", key: "Bb", voice: 1, sets: 51, listed: true },
    { name: "bells", key: "", voice: 1, sets: 27, listed: true },
    { name: "oboe", key: "", voice: 1, sets: 35, listed: true },
    { name: "timpani", key: "", voice: 1, sets: null, listed: false },
  ]
  const sections = (pages: PageEntry[]) => computeVoiceValidationSummary(snowy, pages).sections

  it("offers the band's voices the set has no row for, a shared part's too", () => {
    const other = otherPickerGroups(sections([page("c", "clarinet", 1), shared]), usual)
    expect(voices(other).map((v) => v.heading)).toEqual(["Oboe", "Bells", "Timpani"])
    expect(other.map((g) => g.displayName)).toEqual(["Obo", "Slagverk"])
  })

  it("shows a catalog voice only for a search, found by its Norwegian name", () => {
    const other = otherPickerGroups(sections([page("c", "clarinet", 1), shared]), usual)
    expect(voices(filterPickerGroups(other, "")).map((v) => v.heading)).toEqual(["Oboe", "Bells"])
    expect(voices(filterPickerGroups(other, "klokkespill")).map((v) => v.heading)).toEqual(["Bells"])
    expect(voices(filterPickerGroups(other, "pauker")).map((v) => v.heading)).toEqual(["Timpani"])
  })

  it("gives back the voice a page gets for a row key, nothing for a voice of the set", () => {
    const other = otherPickerGroups(sections([page("c", "clarinet", 1), shared]), usual)
    const bells = voices(other).find((v) => v.heading === "Bells")
    expect(otherInstrumentOf(other, bells?.rowKey ?? "")).toEqual({ name: "bells", key: "", voice: 1 })
    expect(otherInstrumentOf(other, "clarinet|Bb|1|")).toBeNull()
  })

  it("puts the picked page on a row of its own, which leaves the list", () => {
    const bellsPage = page("kl", "bells", 1)
    const rows = sections([page("c", "clarinet", 1), shared, bellsPage]).flatMap((s) =>
      s.rows.map((r) => [s.displayName, r.instrument.name, r.pages.map((p) => p.id)]),
    )
    expect(rows).toContainEqual(["Slagverk", "bells", ["kl"]])
    const other = otherPickerGroups(sections([page("c", "clarinet", 1), shared, bellsPage]), usual)
    expect(voices(other).map((v) => v.heading)).not.toContain("Bells")
  })
})
