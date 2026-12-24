import { describe, it, expect } from "vitest"
import type { PageEntry } from "@/app/_components/types"
import {
  computeVoiceValidationSummary,
  hasApprovedPage,
  unplacedPages,
  voiceRowPages,
  type ExpectedInstrument,
} from "./voice-validation-summary"

function instrumentPage(
  id: string,
  inst: { name: string; key: string; voice: number; clef?: string; part?: string },
): PageEntry {
  return {
    id,
    name: id,
    jobId: "job",
    cleanStatus: "done",
    activeStage: null,
    pageCategory: "instrument",
    assignedInstrument: { ...inst, group: "" },
  }
}

describe("computeVoiceValidationSummary — hasOverview", () => {
  it("is true when an overview declared the expected voices", () => {
    const expected: ExpectedInstrument[] = [
      { name: "Flute", key: "C", voice: 1, source: "overview", raw: "Flute" },
      { name: "Tuba", key: "C", voice: 1, source: "overview", raw: "Tuba" },
    ]
    const pages = [instrumentPage("p1", { name: "Flute", key: "C", voice: 1 })]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(summary.hasOverview).toBe(true)
    expect(summary.hasExpected).toBe(true)
    // Tuba has no page → counts as missing against the declared list.
    expect(summary.totalCount).toBe(2)
    expect(summary.foundCount).toBe(1)
    expect(summary.missingNames.length).toBe(1)
  })

  it("is false when there is no overview (only scan-only fallback)", () => {
    const expected: ExpectedInstrument[] = [
      { name: "Flute", key: "C", voice: 1, source: "scan-only" },
      { name: "Tuba", key: "C", voice: 1, source: "scan-only" },
    ]
    const pages = [
      instrumentPage("p1", { name: "Flute", key: "C", voice: 1 }),
      instrumentPage("p2", { name: "Tuba", key: "C", voice: 1 }),
    ]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(summary.hasOverview).toBe(false)
    // No declared list → nothing can be "missing"; the count is just what we
    // collected from the pages.
    expect(summary.missingNames).toEqual([])
    expect(summary.foundCount).toBe(summary.totalCount)
  })

  it("is false when there are no expected instruments at all", () => {
    const pages = [instrumentPage("p1", { name: "Flute", key: "C", voice: 1 })]

    const summary = computeVoiceValidationSummary(null, pages)

    expect(summary.hasOverview).toBe(false)
    expect(summary.hasExpected).toBe(false)
  })
})

describe("computeVoiceValidationSummary: a voice with a clef or key variant", () => {
  it("counts the voice once when the variant row has the page", () => {
    const expected: ExpectedInstrument[] = [
      { name: "euphonium", key: "", voice: 1, source: "overview", raw: "Euphonium" },
      { name: "flute", key: "D", voice: 1, source: "overview", raw: "Flute" },
      { name: "euphonium", key: "", voice: 1, clef: "treble", source: "overview-variant", raw: "" },
      { name: "flute", key: "", voice: 1, source: "overview-variant", raw: "" },
      { name: "tuba", key: "", voice: 1, source: "overview", raw: "Tuba" },
    ]
    const pages = [
      instrumentPage("p1", { name: "euphonium", key: "", voice: 1, clef: "treble" }),
      instrumentPage("p2", { name: "flute", key: "", voice: 1 }),
    ]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(summary.orderedRows).toHaveLength(3)
    expect(summary.totalCount).toBe(3)
    expect(summary.foundCount).toBe(2)
  })
})

describe("computeVoiceValidationSummary — optional parts", () => {
  // "Et lys imot mørketida": the overview lists the solo and an optional
  // choir. Only the solo was scanned; the set is still complete.
  const expected: ExpectedInstrument[] = [
    { name: "vocal", key: "", voice: 0, source: "overview", raw: "Vocal- or Instrumental Solo" },
    { name: "vocal", key: "", voice: 1, source: "overview", raw: "Opt. SATB Choir" },
    { name: "Tuba", key: "C", voice: 1, source: "overview", raw: "Tuba" },
  ]

  it("does not count an unscanned optional part as missing", () => {
    const pages = [
      instrumentPage("p1", { name: "vocal", key: "", voice: 0 }),
      instrumentPage("p2", { name: "Tuba", key: "C", voice: 1 }),
    ]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(summary.missingNames).toEqual([])
    expect(summary.foundCount).toBe(2)
    expect(summary.totalCount).toBe(2)
    expect(summary.orderedRows.map((r) => r.raw)).not.toContain("Opt. SATB Choir")

    const choir = summary.sections
      .flatMap((s) => s.rows)
      .find((r) => r.raw === "Opt. SATB Choir")
    expect(choir).toMatchObject({ isOptional: true, isMissing: false })
  })

  it("counts an optional part as found once it is scanned", () => {
    const pages = [
      instrumentPage("p1", { name: "vocal", key: "", voice: 0 }),
      instrumentPage("p2", { name: "vocal", key: "", voice: 1 }),
      instrumentPage("p3", { name: "Tuba", key: "C", voice: 1 }),
    ]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(summary.foundCount).toBe(3)
    expect(summary.totalCount).toBe(3)
  })
})

describe("computeVoiceValidationSummary — family lines in the overview", () => {
  // "That's Entertainment": the condensed score lists "SAXES", which the
  // parser reads as the generic saxophone. The alto, tenor and baritone sax
  // pages are those saxes.
  const expected: ExpectedInstrument[] = [
    { name: "saxophone", key: "", voice: 1, source: "overview", raw: "SAXES" },
    { name: "flute", key: "", voice: 1, source: "overview", raw: "FL." },
  ]

  it("is covered by any sax part", () => {
    const pages = [
      instrumentPage("p1", { name: "alto sax", key: "Eb", voice: 1 }),
      instrumentPage("p2", { name: "tenor sax", key: "Bb", voice: 1 }),
      instrumentPage("p3", { name: "flute", key: "", voice: 1 }),
    ]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(summary.missingNames).toEqual([])
  })

  it("is still missing when no sax part was scanned", () => {
    const pages = [instrumentPage("p3", { name: "flute", key: "", voice: 1 })]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(summary.missingNames).toHaveLength(1)
  })
})

type MarkLetters = string[] | null | undefined

/** Instrument page with rehearsal-mark analysis: a string[] of letters, []
 *  (positive "no letters"), null (detection failed → unknown), or undefined
 *  (pre-detector row → unknown). */
function letterPage(
  id: string,
  inst: { name: string; key: string; voice: number },
  letters: MarkLetters,
): PageEntry {
  return {
    ...instrumentPage(id, inst),
    analysis: {
      orientation: 0,
      skewDeg: 0,
      isBlank: false,
      crop: { left: 0, top: 0, width: 100, height: 100 },
      staffSystemCount: 10,
      hasFinalBarline: false,
      rehearsalMarks:
        letters === null || letters === undefined
          ? letters
          : letters.map((letter) => ({ letter, xFrac: 0, yFrac: 0, confidence: 1 })),
    },
  }
}

describe("computeVoiceValidationSummary — unknown rehearsal letters", () => {
  const voices = ["Flute", "Oboe", "Clarinet", "Trumpet", "Horn"]
  const expectedFor = (names: string[]): ExpectedInstrument[] =>
    names.map((name) => ({ name, key: "C", voice: 1, source: "overview" as const, raw: name }))

  it("flags a voice whose KNOWN letters miss the consensus", () => {
    const expected = expectedFor(voices)
    const pages = voices.map((name, i) =>
      letterPage(`p${i}`, { name, key: "C", voice: 1 }, i === 0 ? ["A"] : ["A", "B", "C"]),
    )
    const summary = computeVoiceValidationSummary(expected, pages)
    const flute = summary.orderedRows.find((r) => r.instrument.name === "Flute")!
    expect(flute.missingRehearsalLetters).toEqual(["B", "C"])
    expect(flute.isStructurallyShort).toBe(true)
  })

  it("does NOT flag a voice whose letters are unknown (detection failed)", () => {
    const expected = expectedFor(voices)
    const pages = voices.map((name, i) =>
      letterPage(`p${i}`, { name, key: "C", voice: 1 }, i === 0 ? null : ["A", "B", "C"]),
    )
    const summary = computeVoiceValidationSummary(expected, pages)
    const flute = summary.orderedRows.find((r) => r.instrument.name === "Flute")!
    // Unknown letters → no claim in either direction.
    expect(flute.missingRehearsalLetters).toBeNull()
    expect(flute.isStructurallyShort).toBe(false)
  })

  it("treats pre-detector rows (no rehearsalMarks field) as unknown", () => {
    const expected = expectedFor(voices)
    const pages = voices.map((name, i) =>
      letterPage(`p${i}`, { name, key: "C", voice: 1 }, i === 0 ? undefined : ["A", "B", "C"]),
    )
    const summary = computeVoiceValidationSummary(expected, pages)
    const flute = summary.orderedRows.find((r) => r.instrument.name === "Flute")!
    expect(flute.missingRehearsalLetters).toBeNull()
    expect(flute.isStructurallyShort).toBe(false)
  })

  it("a voice is unknown when ANY of its pages is unanalysed", () => {
    const expected = expectedFor(voices)
    const pages = [
      letterPage("f1", { name: "Flute", key: "C", voice: 1 }, ["A"]),
      letterPage("f2", { name: "Flute", key: "C", voice: 1 }, null),
      ...voices.slice(1).map((name, i) =>
        letterPage(`p${i}`, { name, key: "C", voice: 1 }, ["A", "B", "C"]),
      ),
    ]
    const summary = computeVoiceValidationSummary(expected, pages)
    const flute = summary.orderedRows.find((r) => r.instrument.name === "Flute")!
    // The null page could be the one carrying B and C — no claim.
    expect(flute.missingRehearsalLetters).toBeNull()
    expect(flute.isStructurallyShort).toBe(false)
  })

  it("excludes unknown voices from the consensus denominator", () => {
    // 3 voices know their letters (all share A,B,C); 2 are unknown. With
    // unknown voices excluded, the 3 known voices form a consensus and a
    // 4th known voice missing the letters still flags.
    const expected = expectedFor([...voices, "Tuba"])
    const pages = [
      ...voices.slice(0, 3).map((name, i) =>
        letterPage(`p${i}`, { name, key: "C", voice: 1 }, ["A", "B", "C"]),
      ),
      letterPage("p3", { name: voices[3], key: "C", voice: 1 }, null),
      letterPage("p4", { name: voices[4], key: "C", voice: 1 }, null),
      letterPage("p5", { name: "Tuba", key: "C", voice: 1 }, []),
    ]
    const summary = computeVoiceValidationSummary(expected, pages)
    const tuba = summary.orderedRows.find((r) => r.instrument.name === "Tuba")!
    // Tuba's [] is a KNOWN "no letters" claim → it misses the consensus.
    expect(tuba.missingRehearsalLetters).toEqual(["A", "B", "C"])
    expect(tuba.isStructurallyShort).toBe(true)
  })

  it("stays quiet when letters were detected on a sub-majority of known voices", () => {
    // Letters on 2 of 6 known voices — below the majority → no consensus,
    // nothing flags (low-recall guard unchanged).
    const expected = expectedFor([...voices, "Tuba"])
    const names = [...voices, "Tuba"]
    const pages = names.map((name, i) =>
      letterPage(`p${i}`, { name, key: "C", voice: 1 }, i < 2 ? ["A", "B"] : []),
    )
    const summary = computeVoiceValidationSummary(expected, pages)
    for (const row of summary.orderedRows) {
      expect(row.isStructurallyShort).toBe(false)
    }
  })
})

describe("computeVoiceValidationSummary — same name, different clef", () => {
  // Et lys imot mørketida (set xwAKftfzn4yBveZz9j6N4): a solo euphonium in
  // B.C. and one in T.C. are two voices but used to share one heading.
  const bc = { name: "euphonium", key: "", voice: 0, clef: "bass" }
  const tc = { name: "euphonium", key: "", voice: 0, clef: "treble" }
  // Without an overview, rows take the family from the page itself.
  const page = (id: string, inst: typeof bc): PageEntry => {
    const p = instrumentPage(id, inst)
    return { ...p, assignedInstrument: { ...inst, group: "baryton-euphonium" } }
  }

  it("names each clef in the label when the overview lists both", () => {
    const expected: ExpectedInstrument[] = [
      { ...bc, source: "overview", raw: "Solo Euphonium" },
      { ...tc, source: "overview", raw: "Solo Euphonium/Trombone Bb (TC)" },
      { name: "cornet", key: "Bb", voice: 1, source: "overview", raw: "Cornet" },
    ]
    const pages = [
      instrumentPage("p1", bc),
      instrumentPage("p2", tc),
      instrumentPage("p3", { name: "cornet", key: "Bb", voice: 1 }),
    ]

    const summary = computeVoiceValidationSummary(expected, pages)
    const labels = summary.orderedRows.map((r) => r.label)

    expect(labels).toContain("euphonium solo (BC)")
    expect(labels).toContain("euphonium solo (TC)")
    // A unique heading stays short.
    expect(labels).toContain("cornet (Bb)")
  })

  it("shows a two-page B.C. part under a clef-less overview line as one row", () => {
    // Cirque Du Soleil (set _rDeer8HeaXi37XzfWECr): the overview says only
    // "Euphonium". After clef consensus both pages carry the bass clef, the
    // scan adds the B.C. variant, and the empty overview line is covered.
    const bc1 = { name: "euphonium", key: "", voice: 1, clef: "bass" }
    const expected: ExpectedInstrument[] = [
      { name: "euphonium", key: "", voice: 1, source: "overview", raw: "Euphonium" },
      { ...bc1, source: "overview-variant", raw: "" },
    ]
    const summary = computeVoiceValidationSummary(expected, [instrumentPage("p1", bc1), instrumentPage("p2", bc1)])
    const rows = summary.orderedRows.filter((r) => r.instrument.name === "euphonium")

    expect(rows).toHaveLength(1)
    expect(rows[0].pages.map((p) => p.id)).toEqual(["p1", "p2"])
    expect(summary.missingNames).toEqual([])
  })

  it("gives each clef its own row when the overview text is the same", () => {
    const expected: ExpectedInstrument[] = [
      { ...bc, source: "overview", raw: "Euphonium" },
      { ...tc, source: "overview", raw: "Euphonium" },
    ]
    const summary = computeVoiceValidationSummary(expected, [
      instrumentPage("p1", bc),
      instrumentPage("p2", tc),
    ])

    expect(summary.orderedRows.map((r) => r.label).sort()).toEqual([
      "euphonium solo (BC)",
      "euphonium solo (TC)",
    ])
    expect(summary.orderedRows.every((r) => r.pages.length === 1)).toBe(true)
  })

  it("keeps the two voices apart without an overview", () => {
    const summary = computeVoiceValidationSummary(null, [
      page("p1", bc),
      page("p2", tc),
    ])

    expect(summary.orderedRows.map((r) => r.label).sort()).toEqual([
      "euphonium solo (BC)",
      "euphonium solo (TC)",
    ])
  })

  it("hands the clef to a page dropped on the row", () => {
    const summary = computeVoiceValidationSummary(null, [
      page("p1", bc),
      page("p2", tc),
    ])
    const tcRow = summary.orderedRows.find((r) => r.label.endsWith("(TC)"))

    expect(tcRow?.instrument).toEqual(tc)
  })

  it("leaves a lone voice without the clef", () => {
    const summary = computeVoiceValidationSummary(null, [page("p1", bc)])

    expect(summary.orderedRows[0].label).toBe("euphonium solo")
  })
})

describe("voiceRowPages", () => {
  it("leaves out the overview, the cover and pages with no voice", () => {
    const expected: ExpectedInstrument[] = [
      { name: "Flute", key: "C", voice: 1, source: "overview", raw: "Flute" },
    ]
    const flute = instrumentPage("p1", { name: "Flute", key: "C", voice: 1 })
    const pages: PageEntry[] = [
      flute,
      { ...flute, id: "overview", name: "overview", pageCategory: "overview", assignedInstrument: null },
      { ...flute, id: "cover", name: "cover", pageCategory: "cover", assignedInstrument: null },
      { ...flute, id: "loose", name: "loose", assignedInstrument: null },
    ]

    const summary = computeVoiceValidationSummary(expected, pages)

    expect(voiceRowPages(summary).map((p) => p.id)).toEqual(["p1"])
  })
})

describe("hasApprovedPage", () => {
  const approved = "2026-12-01T10:00:00.000Z"
  const flute1 = instrumentPage("f1", { name: "Flute", key: "C", voice: 1 })
  const flute2 = instrumentPage("f2", { name: "Flute", key: "C", voice: 1 })
  const tuba = instrumentPage("t1", { name: "Tuba", key: "C", voice: 1 })
  const expected: ExpectedInstrument[] = [
    { name: "Flute", key: "C", voice: 1, source: "overview", raw: "Flute" },
    { name: "Tuba", key: "C", voice: 1, source: "overview", raw: "Tuba" },
  ]

  it("is false when no page is approved", () => {
    const pages = [flute1, flute2, tuba]
    expect(hasApprovedPage(computeVoiceValidationSummary(expected, pages))).toBe(false)
  })

  it("is true when one page of a voice is approved, though the rest are not", () => {
    const pages = [{ ...flute1, pageApprovedAt: approved }, flute2, tuba]
    expect(hasApprovedPage(computeVoiceValidationSummary(expected, pages))).toBe(true)
  })
})

describe("unplacedPages", () => {
  const page = (id: string, extra: Partial<PageEntry> = {}): PageEntry => ({
    id,
    name: id,
    jobId: "job",
    cleanStatus: "done",
    activeStage: null,
    pageCategory: null,
    ...extra,
  })
  const flute = { name: "Flute", key: "C", voice: 1 }
  const expected: ExpectedInstrument[] = [{ name: "Flute", key: "C", voice: 1, source: "overview", raw: "Flute" }]
  const ids = (pages: PageEntry[]) => pages.map((p) => p.id)

  it("lists the shown pages that are in no voice row and are no cover or overview", () => {
    const pages = [
      page("voice", { pageCategory: "instrument", assignedInstrument: flute }),
      page("cover", { pageCategory: "cover" }),
      page("list", { pageCategory: "overview" }),
      page("sideways"),
      page("off-voice", { pageCategorySource: "manual" }),
    ]
    for (const exp of [expected, null]) {
      const summary = computeVoiceValidationSummary(exp, pages)
      expect(ids(unplacedPages(summary.sections, pages))).toEqual(["sideways", "off-voice"])
      expect(summary.unplacedCount).toBe(2)
    }
  })

  it("leaves out ignored pages and duplicates of another page", () => {
    const pages = [
      page("ignored", { ignoredAt: "2026-11-11T10:00:00Z" }),
      page("older-version", { duplicateOfId: "kept" }),
      page("kept"),
    ]
    const summary = computeVoiceValidationSummary(expected, pages)
    expect(ids(unplacedPages(summary.sections, pages))).toEqual(["kept"])
    expect(summary.unplacedCount).toBe(1)
  })

  it("counts a page marked as a part that has no voice, or whose voice has no row", () => {
    const pages = [
      page("no-voice", { pageCategory: "instrument" }),
      // No instrument family has an empty key, so this voice gets no row.
      page("no-row", { pageCategory: "instrument", assignedInstrument: { ...flute, group: "" } }),
    ]
    const summary = computeVoiceValidationSummary(null, pages)
    expect(summary.sections).toEqual([])
    expect(summary.unplacedCount).toBe(2)
  })

  it("is zero when every page has a place", () => {
    const pages = [
      page("voice", { pageCategory: "instrument", assignedInstrument: flute }),
      page("cover", { pageCategory: "cover" }),
    ]
    expect(computeVoiceValidationSummary(expected, pages).unplacedCount).toBe(0)
    expect(computeVoiceValidationSummary(null, []).unplacedCount).toBe(0)
  })
})

// Voices a person made with "Ny stemme" (lib/custom-voice.ts).
describe("computeVoiceValidationSummary: voices made by hand", () => {
  const BLR: ExpectedInstrument = {
    name: "bass line reinforcement",
    key: "",
    voice: 1,
    label: "Bass Line Reinforcement",
    group: "tuba-bass",
    source: "manual",
  }
  const OVERVIEW: ExpectedInstrument[] = [
    { name: "flute", key: "", voice: 1, source: "overview", raw: "Flute" },
    { name: "tuba", key: "", voice: 1, source: "overview", raw: "Tuba" },
  ]
  const blrPage = (id: string): PageEntry => ({
    ...instrumentPage(id, { name: "bass line reinforcement", key: "", voice: 1 }),
    assignedInstrument: { name: "bass line reinforcement", key: "", voice: 1, label: "Bass Line Reinforcement", group: "tuba-bass" },
  })
  const rowsOf = (summary: ReturnType<typeof computeVoiceValidationSummary>, groupKey: string) =>
    summary.sections.find((s) => s.groupKey === groupKey)?.rows ?? []

  it("shows the voice under its label, in the section the person chose", () => {
    const pages = [instrumentPage("f", { name: "flute", key: "", voice: 1 }), blrPage("b1"), blrPage("b2")]
    const summary = computeVoiceValidationSummary([...OVERVIEW, BLR], pages)

    const row = rowsOf(summary, "tuba-bass").find((r) => r.source === "manual")
    expect(row).toMatchObject({ label: "Bass Line Reinforcement", isMissing: false })
    expect(row?.pages.map((p) => p.id)).toEqual(["b1", "b2"])
    expect(summary.sections.some((s) => s.groupKey === "ikke-instrument")).toBe(false)
    expect(summary.unplacedCount).toBe(0)
    // Flute and the hand-made voice are found, the tuba is missing.
    expect(summary.totalCount).toBe(3)
    expect(summary.foundCount).toBe(2)
    expect(summary.missingNames).toEqual(["tuba"])
  })

  it("keeps the row with no pages, never missing and outside the ratio", () => {
    const pages = [
      instrumentPage("f", { name: "flute", key: "", voice: 1 }),
      instrumentPage("t", { name: "tuba", key: "", voice: 1 }),
    ]
    const summary = computeVoiceValidationSummary([...OVERVIEW, BLR], pages)

    const row = rowsOf(summary, "tuba-bass").find((r) => r.source === "manual")
    expect(row).toMatchObject({ label: "Bass Line Reinforcement", pages: [], isMissing: false })
    expect(summary.totalCount).toBe(2)
    expect(summary.foundCount).toBe(2)
    expect(summary.missingNames).toEqual([])
    expect(summary.orderedRows.some((r) => r.source === "manual")).toBe(false)
  })

  it("falls back to ikke-instrument when no section is stored", () => {
    const guide = { ...BLR, name: "rhythm guide", label: "Rhythm Guide", group: undefined }
    const summary = computeVoiceValidationSummary([...OVERVIEW, guide], [])
    expect(rowsOf(summary, "ikke-instrument").map((r) => r.label)).toEqual(["Rhythm Guide"])
  })

  it("groups a custom voice that only its pages know (moved in from another set)", () => {
    const summary = computeVoiceValidationSummary(OVERVIEW, [blrPage("b1")])
    expect(rowsOf(summary, "tuba-bass").map((r) => r.label)).toContain("Bass Line Reinforcement")
    expect(summary.unplacedCount).toBe(0)
  })

  it("works in a set whose only expected voice is the hand-made one", () => {
    const summary = computeVoiceValidationSummary([BLR], [blrPage("b1")])
    expect(summary.hasOverview).toBe(false)
    expect(summary.sections.map((s) => s.groupKey)).toEqual(["tuba-bass"])
    expect(summary.missingNames).toEqual([])
  })
})

describe("computeVoiceValidationSummary: the score", () => {
  const expected: ExpectedInstrument[] = [
    { name: "Flute", key: "C", voice: 1, source: "overview", raw: "Flute" },
    { name: "Tuba", key: "C", voice: 1, source: "overview", raw: "Tuba" },
  ]
  const scorePage = (id: string, sortOrder: number): PageEntry => ({
    id,
    name: id,
    jobId: "job",
    cleanStatus: "done",
    activeStage: null,
    sortOrder,
    pageCategory: "score",
    assignedInstrument: null,
  })

  it("shows the score pages as one Partitur row apart from the voices, in scan order", () => {
    const pages = [scorePage("s2", 2), scorePage("s1", 1), instrumentPage("p1", { name: "Flute", key: "C", voice: 1 })]
    const summary = computeVoiceValidationSummary(expected, pages)
    expect(summary.scoreRow?.label).toBe("Partitur")
    expect(summary.scoreRow?.pages.map((p) => p.id)).toEqual(["s1", "s2"])
    expect(summary.sections.flatMap((s) => s.rows).some((r) => r.isScore)).toBe(false)
    // Not under "Ukategorisert", and counted by page review.
    expect(summary.unplacedCount).toBe(0)
    expect(voiceRowPages(summary).map((p) => p.id)).toEqual(expect.arrayContaining(["s1", "s2", "p1"]))
    // A set with parts is checked as before: the tuba is missing.
    expect(summary.scoreOnly).toBe(false)
    expect(summary.missingNames).toHaveLength(1)
  })

  it("reports nothing missing in a set that holds only a score", () => {
    const summary = computeVoiceValidationSummary(expected, [scorePage("s1", 1)])
    expect(summary.scoreOnly).toBe(true)
    expect(summary.missingNames).toEqual([])
    expect(summary.sections).toEqual([])
    expect(summary.scoreRow?.pages).toHaveLength(1)
  })

  it("is no score-only set when part pages wait for a voice", () => {
    const unread: PageEntry = { ...instrumentPage("u1", { name: "Flute", key: "C", voice: 1 }), pageCategory: null, assignedInstrument: null }
    const summary = computeVoiceValidationSummary(expected, [scorePage("s1", 1), unread])
    expect(summary.scoreOnly).toBe(false)
    expect(summary.missingNames).toHaveLength(2)
  })

  it("has no score row without score pages", () => {
    const summary = computeVoiceValidationSummary(expected, [instrumentPage("p1", { name: "Flute", key: "C", voice: 1 })])
    expect(summary.scoreRow).toBeNull()
    expect(summary.scoreOnly).toBe(false)
  })
})

describe("computeVoiceValidationSummary, a flex set", () => {
  const flexPages = [
    instrumentPage("h3", { name: "horn", key: "F", voice: 1, part: "3" }),
    instrumentPage("h1", { name: "horn", key: "F", voice: 1, part: "1" }),
    instrumentPage("f1", { name: "flute", key: "", voice: 1, part: "1" }),
    instrumentPage("s", { name: "trumpet", key: "Bb", voice: 1, part: "super" }),
    instrumentPage("d", { name: "drum set", key: "", voice: 1 }),
  ]
  const found: ExpectedInstrument[] = flexPages.map((p) => ({ ...p.assignedInstrument!, source: "scan-only" }))

  it("groups the voices by part, with the voices that have none last", () => {
    const summary = computeVoiceValidationSummary(found, flexPages)
    expect(summary.sections.map((s) => [s.displayName, s.rows.flatMap((r) => r.pages.map((p) => p.id))])).toEqual([
      ["Part 1", ["f1", "h1"]],
      ["Part 2", []],
      ["Part 3", ["h3"]],
      ["Super Part", ["s"]],
      ["Slagverk", ["d"]],
    ])
  })

  it("misses the part no sheet has, and nothing else", () => {
    const summary = computeVoiceValidationSummary(found, flexPages)
    expect(summary).toMatchObject({ missingNames: ["Part 2"], foundCount: 5, totalCount: 6, hasOverview: false, hasFlexParts: true })
    expect(summary.sections[1].rows[0]).toMatchObject({ isMissing: true, instrument: { name: "part 2", part: "2", label: "Part 2" } })
  })

  it("counts up to the parts a score names", () => {
    const score: PageEntry = {
      ...instrumentPage("score", { name: "", key: "", voice: 1 }),
      pageCategory: "score",
      assignedInstrument: null,
      analysis: { orientation: 0, skewDeg: 0, isBlank: false, crop: { left: 0, top: 0, width: 1, height: 1 }, flexPartCount: 5 },
    }
    expect(computeVoiceValidationSummary(found, [...flexPages, score]).missingNames).toEqual(["Part 2", "Part 4", "Part 5"])
  })

  it("goes by the instrument list when the set has one", () => {
    const list: ExpectedInstrument[] = [
      { name: "horn", key: "F", voice: 1, raw: "F Horn", source: "overview" },
      { name: "oboe", key: "", voice: 1, raw: "Oboe", source: "overview" },
    ]
    const summary = computeVoiceValidationSummary([...list, ...found], flexPages)
    expect(summary).toMatchObject({ missingNames: ["oboe"], hasOverview: true, hasFlexParts: false })
  })

  it("puts a page on a list line that names no part", () => {
    const list: ExpectedInstrument[] = [{ name: "horn", key: "F", voice: 1, raw: "F Horn", source: "overview" }]
    expect(computeVoiceValidationSummary(list, [flexPages[0]]).missingNames).toEqual([])
  })
})

describe("computeVoiceValidationSummary — missing songs in a song book", () => {
  const song = (id: string, name: string, sortOrder: number, songs: number[]): PageEntry => ({
    ...instrumentPage(id, { name, key: "", voice: 1 }),
    sortOrder,
    analysis: { orientation: 0, skewDeg: 0, isBlank: false, crop: { left: 0, top: 0, width: 1, height: 1 }, pageOrder: { songs, first: true } },
  })
  const fullVoice = (name: string) =>
    [[1, 2], [3, 4], [5], [6, 7], [8]].map((songs, i) => song(`${name}-${i}`, name, i, songs))
  const expected: ExpectedInstrument[] = ["Flute", "Clarinet", "Trumpet"].map((name) => ({
    name,
    key: "",
    voice: 1,
    source: "scan-only",
  }))

  it("counts a voice that lacks songs as short and names the songs, with no other signal", () => {
    const pages = [song("flute-0", "Flute", 0, [8]), ...fullVoice("Clarinet"), ...fullVoice("Trumpet")]
    const summary = computeVoiceValidationSummary(expected, pages)
    const flute = summary.orderedRows.find((r) => r.instrument.name === "Flute")
    expect(flute?.missingSongs).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(flute?.isStructurallyShort).toBe(true)
    expect(summary.shortNames).toHaveLength(1)
    expect(summary.orderedRows.find((r) => r.instrument.name === "Clarinet")?.missingSongs).toBeUndefined()
  })

  it("leaves the score out: it is never short and does not vote", () => {
    // The score prints a heading only on the first page of each song.
    const score: PageEntry = { ...song("score-0", "", 9, [8]), pageCategory: "score", assignedInstrument: null }
    const summary = computeVoiceValidationSummary(expected, [score, ...fullVoice("Flute"), ...fullVoice("Clarinet")])
    expect(summary.scoreRow?.isStructurallyShort).toBe(false)
    expect(summary.scoreRow?.missingSongs).toBeUndefined()
    expect(summary.shortNames).toEqual([])
  })
})
