/**
 * Shared parts in the voice table: one sheet whose label names several
 * instruments ("Trombones / Baritone BC / Bassoon") is one voice named by
 * that label. See docs/spec.md, *Shared parts*.
 */
import { describe, it, expect } from "vitest"
import type { AssignedInstrument, PageEntry } from "@/app/_components/types"
import { matchPagesToExpectedSlots } from "./match-expected"
import { computeVoiceValidationSummary, type ExpectedInstrument } from "./voice-validation-summary"

function page(id: string, inst: AssignedInstrument): PageEntry {
  return {
    id,
    name: id,
    jobId: "job",
    cleanStatus: "done",
    activeStage: null,
    pageCategory: "instrument",
    assignedInstrument: inst,
  }
}

const listed = (name: string, raw: string, extras: Partial<ExpectedInstrument> = {}): ExpectedInstrument => ({
  name,
  key: "",
  voice: 1,
  raw,
  source: "overview",
  ...extras,
})

const SHARED = "trombone+baritone+bassoon"
const SHARED_LABEL = "Trombones / Baritone BC / Bassoon"

/** The instrument list of "A Snowy Christmas Day", cut down. */
const SNOWY_LIST: ExpectedInstrument[] = [
  listed("flute+piccolo", "C Flute-Piccolo. . .. . .", { key: "C", label: "C Flute-Piccolo" }),
  listed("oboe", "Oboe . . . ."),
  listed("bassoon", "Bassoon*"),
  listed("trombone", "Trombones*"),
  listed("baritone", "Baritone B.C.*", { clef: "bass" }),
  listed("tuba", "Tuba*"),
]

const rowsOf = (expected: ExpectedInstrument[] | null, pages: PageEntry[]) =>
  computeVoiceValidationSummary(expected, pages).sections.flatMap((s) => s.rows)

describe("a shared part in the voice table", () => {
  it("is one row named by its label, in the family of the first instrument", () => {
    const pages = [
      page("p1", { name: SHARED, key: "", voice: 1, label: SHARED_LABEL }),
      page("p2", { name: SHARED, key: "", voice: 1, label: SHARED_LABEL, pageIndex: 2 }),
    ]
    const summary = computeVoiceValidationSummary(null, pages)

    expect(summary.sections).toHaveLength(1)
    expect(summary.sections[0].groupKey).toBe("trombone")
    const [row] = summary.sections[0].rows
    expect(row.label).toBe(SHARED_LABEL)
    expect(row.pages.map((p) => p.id)).toEqual(["p1", "p2"])
    // A page dropped on the row gets the same voice, label included.
    expect(row.instrument).toMatchObject({ name: SHARED, voice: 1, label: SHARED_LABEL })
  })

  it("is another voice than a plain part of its first instrument in the same set", () => {
    const pages = [
      page("shared", { name: SHARED, key: "", voice: 1, label: SHARED_LABEL }),
      page("plain", { name: "trombone", key: "", voice: 1 }),
    ]
    const rows = rowsOf(null, pages)

    expect(rows).toHaveLength(2)
    expect(new Set(rows.map((r) => r.key)).size).toBe(2)
    expect(rows.find((r) => r.instrument.name === "trombone")?.pages.map((p) => p.id)).toEqual(["plain"])
    expect(rows.find((r) => r.instrument.name === SHARED)?.pages.map((p) => p.id)).toEqual(["shared"])
  })

  it("covers the list's lines for the instruments its label names", () => {
    // Before: the page was an overview with no voice, and trombone and
    // bassoon showed as missing.
    const expected: ExpectedInstrument[] = [
      ...SNOWY_LIST,
      { name: SHARED, key: "", voice: 1, raw: "", label: SHARED_LABEL, source: "scan-only" },
    ]
    const pages = [
      page("shared", { name: SHARED, key: "", voice: 1, label: SHARED_LABEL }),
      page("tuba", { name: "tuba", key: "", voice: 1 }),
      page("flute", { name: "flute+piccolo", key: "C", voice: 1, label: "Flute / Piccolo" }),
    ]
    const summary = computeVoiceValidationSummary(expected, pages)

    // Only the oboe has no page and no shared part that names it.
    expect(summary.missingNames).toEqual(["oboe"])
    const rows = summary.sections.flatMap((s) => s.rows)
    expect(rows.map((r) => r.instrument.name).sort()).toEqual(["flute+piccolo", "oboe", SHARED, "tuba"])
    expect(rows.find((r) => r.instrument.name === SHARED)).toMatchObject({
      label: SHARED_LABEL,
      group: "trombone",
      isMissing: false,
    })
  })

  it("still reports the instruments as missing when the shared part has no page", () => {
    const summary = computeVoiceValidationSummary(SNOWY_LIST, [page("tuba", { name: "tuba", key: "", voice: 1 })])
    expect(summary.missingNames).toEqual(
      expect.arrayContaining(["trombone", "bassoon", "baritone", "C Flute-Piccolo"]),
    )
  })

  it("shows a list line that names two instruments as one row with its label", () => {
    const rows = rowsOf(SNOWY_LIST, [])
    const row = rows.find((r) => r.instrument.name === "flute+piccolo")
    expect(row).toMatchObject({ label: "C Flute-Piccolo", raw: "C Flute-Piccolo", group: "floyte", isMissing: true })
    expect(rows.some((r) => r.instrument.name === "piccolo")).toBe(false)
  })

  it("puts plain Flute pages on the list's Flute-Piccolo row", () => {
    const pages = [
      page("f1", { name: "flute", key: "C", voice: 1 }),
      page("f2", { name: "flute", key: "C", voice: 1, pageIndex: 2 }),
      page("picc", { name: "piccolo", key: "", voice: 1 }),
    ]
    const summary = computeVoiceValidationSummary(SNOWY_LIST, pages)
    const row = summary.sections.flatMap((s) => s.rows).find((r) => r.instrument.name === "flute+piccolo")

    expect(row?.pages.map((p) => p.id).sort()).toEqual(["f1", "f2", "picc"])
    expect(row?.isMissing).toBe(false)
    expect(summary.missingNames).not.toContain("C Flute-Piccolo")
  })

  it("shows the instrument names when a shared part has no stored label", () => {
    const rows = rowsOf(null, [page("p", { name: "oboe+bells", key: "", voice: 1 })])
    expect(rows[0].label).toBe("oboe / bells")
    expect(rows[0].group).toBe("obo")
    expect(rows[0].instrument.label).toBeUndefined()
  })
})

describe("matchPagesToExpectedSlots with shared parts", () => {
  const slots = [
    { name: "flute+piccolo", key: "C", voice: 1 },
    { name: "trombone", key: "", voice: 1 },
    { name: SHARED, key: "", voice: 1 },
  ]

  it("keeps a shared page and a plain page of its first instrument in their own slots", () => {
    const { slotMatches, unmatchedPageIds } = matchPagesToExpectedSlots(slots, [
      { id: "shared", name: SHARED, key: "", voice: 1 },
      { id: "plain", name: "trombone", key: "", voice: 1 },
    ])
    expect(slotMatches.get(`${SHARED}||1|`)).toEqual(["shared"])
    expect(slotMatches.get("trombone||1|")).toEqual(["plain"])
    expect(unmatchedPageIds).toEqual([])
  })

  it("puts a plain page on a shared slot only when the voice number is the same", () => {
    const { slotMatches, unmatchedPageIds } = matchPagesToExpectedSlots(slots, [
      { id: "flute-1", name: "flute", key: "", voice: 1 },
      { id: "flute-2", name: "flute", key: "", voice: 2 },
      { id: "oboe", name: "oboe", key: "", voice: 1 },
    ])
    expect(slotMatches.get("flute+piccolo|C|1|")).toEqual(["flute-1"])
    expect(unmatchedPageIds).toEqual(["flute-2", "oboe"])
  })

  it("never puts a shared page on a plain slot of one of its instruments", () => {
    const { slotMatches, unmatchedPageIds } = matchPagesToExpectedSlots(
      [{ name: "trombone", key: "", voice: 1 }],
      [{ id: "shared", name: SHARED, key: "", voice: 1 }],
    )
    expect(slotMatches.get("trombone||1|")).toEqual([])
    expect(unmatchedPageIds).toEqual(["shared"])
  })
})
