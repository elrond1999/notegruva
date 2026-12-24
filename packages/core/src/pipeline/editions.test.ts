import { describe, expect, it } from "vitest"
import { detectEditions, setsOfEdition, type EditionPage } from "./editions.js"
import { matchExistingSet, separateEditions, type PageEvidence, type PageGroup } from "./group-pages.js"

const BAND = ["Evening Song", "For Concert Band", "ANNA BERG"]
const FLEX = ["Evening song", "For Concert Band!", "ANNA BERG"]

const INSTRUMENTS = ["flute", "clarinet", "alto sax", "trumpet", "horn", "trombone", "tuba"]

function page(id: string, instrument: string | null, header: string[], more: Partial<EditionPage> = {}): EditionPage {
  return {
    fileId: id,
    pageType: "instrument",
    voice: instrument === null ? null : { instrument, number: 1 },
    lines: header.map((text, i) => ({ text, y: 0.03 + i * 0.02 })),
    ...more,
  }
}

const band = (count = INSTRUMENTS.length) =>
  INSTRUMENTS.slice(0, count).map((name) => page(`band-${name}`, name, [name, ...BAND]))
const flex = (count = INSTRUMENTS.length) =>
  INSTRUMENTS.slice(0, count).map((name, i) => page(`flex-${name}`, name, [`Part ${(i % 4) + 1} in C`, name, ...FLEX]))
/** Prints the part's name and nothing else. */
const small = (count = INSTRUMENTS.length) =>
  INSTRUMENTS.slice(0, count).map((name) => page(`small-${name}`, name, [name]))
const ids = (pages: EditionPage[]) => pages.map((p) => p.fileId)

describe("detectEditions", () => {
  it("finds a flex edition beside an ordinary one", () => {
    const pages = [...band(), ...flex()]
    expect(detectEditions(pages)).toEqual({ flex: ids(flex()), ordinary: ids(band()), third: [] })
  })

  it("finds none in a set that holds one edition", () => {
    expect(detectEditions(band())).toBeNull()
    expect(detectEditions([...band(), ...band()])).toBeNull()
    // Flexible music has a few sheets with no number.
    const percussion = ["bells", "drums", "percussion"].map((name) => page(name, name, [name, ...FLEX]))
    expect(detectEditions([...flex(), ...percussion])).toBeNull()
    // An ordinary set with a stray "Part 1 in C" on some sheets.
    expect(detectEditions([...band(), ...flex(4)])).toBeNull()
  })

  it("wants the same band in both", () => {
    const strings = ["violin", "viola", "cello", "harp", "piano"].map((name) => page(name, name, [name, ...BAND]))
    expect(detectEditions([...strings, ...flex()])).toBeNull()
  })

  it("sorts a sheet with no number by the header it prints", () => {
    const flexDrums = page("flex-drums", "drums", ["Drums", ...FLEX])
    const bandDrums = page("band-drums", "drums", ["Drums", ...BAND])
    const editions = detectEditions([...band(), bandDrums, ...flex(), flexDrums])
    expect(editions?.flex).toEqual([...ids(flex()), "flex-drums"])
    expect(editions?.ordinary).toEqual([...ids(band()), "band-drums"])
  })

  it("leaves a sheet nothing speaks for where it is", () => {
    // The line both print says nothing, and a cover may be anyone's.
    const tie = page("tie", "oboe", ["Oboe", "ANNA BERG"])
    const cover = page("cover", null, ["Evening"], { pageType: "cover" })
    const editions = detectEditions([...band(), ...flex(), tie, cover])
    expect(editions?.ordinary).toEqual([...ids(band()), "tie", "cover"])
    expect(editions?.third).toEqual([])
  })

  it("keeps page 2 of a part with its page 1", () => {
    const sheet = (pageNumber: number) => ({ sourceId: "scan", pageNumber })
    const parts = flex().map((p, i) => ({ ...p, sheet: sheet(i * 2 + 1) }))
    const seconds = INSTRUMENTS.map((name, i) => page(`flex-${name}-2`, name, ["cresc."], { pageIndex: 2, sheet: sheet(i * 2 + 2) }))
    const editions = detectEditions([...band(), ...parts, ...seconds])
    expect(editions?.flex).toEqual([...ids(parts), ...ids(seconds)])
    expect(editions?.third).toEqual([])
  })

  it("finds a third edition by what it does not print", () => {
    const score = page("score", null, ["Fl.", "Cl."], { pageType: "score" })
    const nameless = page("nameless", null, ["mf"], { pageType: null })
    const editions = detectEditions([...band(), ...flex(), ...small(), score, nameless])
    expect(editions?.third).toEqual([...ids(small()), "score", "nameless"])
    expect(editions?.ordinary).toEqual(ids(band()))
  })

  it("needs four of its instruments in the ordinary edition too", () => {
    expect(detectEditions([...band(), ...flex(), ...small(3)])?.third).toEqual([])
  })

  it("still finds the third once the flex edition is out", () => {
    const left = [...band(), ...small()]
    expect(detectEditions(left)).toBeNull()
    expect(detectEditions(left, { flexIsOut: true })).toEqual({ flex: [], ordinary: ids(band()), third: ids(small()) })
    expect(detectEditions(band(), { flexIsOut: true })).toBeNull()
  })
})

describe("the sets of two editions", () => {
  const ordinary = { id: "band", title: "Evening Song", arrangers: ["Anna Berg"] }
  const numbered = { ...ordinary, id: "flex", editionOf: "band", numbered: true }
  const sets = [ordinary, numbered]
  const group: PageGroup = { pageIds: ["a", "b", "c", "d"], title: "evening song", titles: [], arrangers: ["anna berg"], unsure: null }
  const pages = (says: Record<string, boolean>) =>
    new Map<string, PageEvidence>(
      group.pageIds.map((id) => [id, { id, title: "", pageType: null, ...(id in says ? { numberedPart: says[id] } : {}) }]),
    )

  it("keeps the set the pages can belong to", () => {
    expect(setsOfEdition(sets, true).map((s) => s.id)).toEqual(["flex"])
    expect(setsOfEdition(sets, false).map((s) => s.id)).toEqual(["band"])
    expect(setsOfEdition(sets, undefined)).toEqual(sets)
    // Not split from each other: nothing is known about them.
    expect(setsOfEdition([ordinary, { ...ordinary, id: "other" }], true)).toHaveLength(2)
  })

  it("matches pages with their own edition", () => {
    expect(matchExistingSet(group, sets).kind).toBe("ambiguous")
    expect(matchExistingSet({ ...group, numbered: true }, sets)).toEqual({ kind: "match", id: "flex" })
    expect(matchExistingSet({ ...group, numbered: false }, sets)).toEqual({ kind: "match", id: "band" })
  })

  it("cuts a group that holds pages of both", () => {
    const cut = separateEditions([group], pages({ a: true, c: false }), sets)
    expect(cut.map(({ pageIds, numbered }) => ({ pageIds, numbered }))).toEqual([
      { pageIds: ["a", "b"], numbered: true },
      { pageIds: ["c", "d"], numbered: false },
    ])
  })

  it("leaves every other group alone", () => {
    expect(separateEditions([group], pages({}), sets)).toEqual([group])
    expect(separateEditions([group], pages({ a: true, c: false }), [ordinary])).toEqual([group])
    expect(separateEditions([{ ...group, title: "loch lomond" }], pages({ a: true, c: false }), sets)).toHaveLength(1)
  })
})
