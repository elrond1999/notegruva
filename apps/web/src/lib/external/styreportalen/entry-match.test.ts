import { describe, expect, it } from "vitest"
import {
  arrangerAgrees,
  arrangerConflicts,
  matchEntries,
  planEntryMatches,
  normalizeTitle,
  titleSimilarity,
} from "./entry-match"
import type { ArchiveEntry, MatchSet } from "./entry-match"

function entry(externalId: string, title: string, extra: Partial<ArchiveEntry> = {}): ArchiveEntry {
  return {
    externalId,
    title,
    arranger: null,
    archiveNumber: null,
    fileCount: null,
    noteSetId: null,
    ...extra,
  }
}

describe("normalizeTitle", () => {
  it("ignores case, punctuation and accents, and folds Norwegian letters", () => {
    expect(normalizeTitle("  Det går et festtog gjennom landet! ")).toBe(
      "det gar et festtog gjennom landet",
    )
    expect(normalizeTitle("Bruremarsj fra Lødingen")).toBe(normalizeTitle("Bruremarsj fra Lodingen"))
    expect(normalizeTitle("Æ e trønder")).toBe("ae e tronder")
  })
})

describe("titleSimilarity", () => {
  it("is 1 only for the same normalized title", () => {
    expect(titleSimilarity("fresh", "fresh")).toBe(1)
    expect(titleSimilarity("fresh", "fresh prince")).toBeLessThan(1)
  })

  it("rates an OCR slip and an added word as near", () => {
    expect(titleSimilarity("stars and stripes forever", "stars and stripes forevor")).toBeGreaterThanOrEqual(0.75)
    expect(titleSimilarity("bruremarsj fra lodingen", "bruremarsj fra lodingen arr hansen")).toBeGreaterThanOrEqual(0.75)
  })

  it("rates a different song as far", () => {
    expect(titleSimilarity("fresh", "fresh prince")).toBeLessThan(0.75)
    expect(titleSimilarity("bruremarsj fra lodingen", "bruremarsj fra hardanger")).toBeLessThan(0.75)
  })
})

describe("arrangerConflicts", () => {
  it("agrees on the same person in either name order", () => {
    expect(arrangerConflicts(["Ola Nordmann"], "Nordmann, Ola")).toBe(false)
  })

  it("does not conflict when either side is unknown", () => {
    expect(arrangerConflicts([], "Ola Nordmann")).toBe(false)
    expect(arrangerConflicts(["Ola Nordmann"], null)).toBe(false)
    expect(arrangerConflicts(["Ola Nordmann"], "  ")).toBe(false)
  })

  it("conflicts on a different person", () => {
    expect(arrangerConflicts(["Ola Nordmann"], "Kari Hansen")).toBe(true)
  })
})

describe("arrangerAgrees", () => {
  it("needs a shared name on both sides", () => {
    expect(arrangerAgrees(["Ola Nordmann"], "Nordmann, Ola")).toBe(true)
    expect(arrangerAgrees(["Ola Nordmann"], "Kari Hansen")).toBe(false)
    expect(arrangerAgrees([], "Ola Nordmann")).toBe(false)
    expect(arrangerAgrees(["Ola Nordmann"], null)).toBe(false)
    expect(arrangerAgrees([], null)).toBe(false)
  })
})

describe("matchEntries", () => {
  const set = { title: "Bruremarsj fra Lødingen", arranger: ["Ola Nordmann"] }
  const ola = { arranger: "Nordmann, Ola" }
  const ids = (entries: ArchiveEntry[]) => matchEntries(set, entries).map((c) => c.externalId)

  it("offers the entry with the same title and arranger, and nothing else", () => {
    expect(ids([entry("a", "Bruremarsj fra Lodingen", ola), entry("b", "Fresh")])).toEqual(["a"])
  })

  it("offers the same title with no arranger on either side", () => {
    expect(ids([entry("a", "Bruremarsj fra Lødingen")])).toEqual(["a"])
    const ours = matchEntries({ ...set, arranger: [] }, [entry("a", "Bruremarsj fra Lødingen", ola)])
    expect(ours.map((c) => c.externalId)).toEqual(["a"])
  })

  it("offers a near title and a same title with another arranger", () => {
    expect(ids([entry("a", "Bruremarsj fra Lødingen (arr. Hansen)")])).toEqual(["a"])
    expect(ids([entry("a", "Bruremarsj fra Lødingen", { arranger: "Kari Hansen" })])).toEqual(["a"])
  })

  it("puts the same title before a near one", () => {
    expect(ids([entry("near", "Bruremarsj fra Lødingen 2"), entry("same", "Bruremarsj fra Lødingen")])).toEqual([
      "same",
      "near",
    ])
  })

  it("puts the entry whose arranger agrees first among equal titles", () => {
    expect(
      ids([
        entry("other", "Bruremarsj fra Lødingen", { arranger: "Kari Hansen" }),
        entry("unknown", "Bruremarsj fra Lødingen"),
        entry("ours", "Bruremarsj fra Lødingen", ola),
      ]),
    ).toEqual(["ours", "unknown", "other"])
  })

  it("counts one entry seen in Notegruva and in the portal once, with both sources' fields", () => {
    const m = matchEntries(set, [
      entry("a", "Bruremarsj fra Lødingen", { noteSetId: "ns1", ...ola }),
      entry("a", "Bruremarsj fra Lødingen", { archiveNumber: "1", fileCount: 3 }),
    ])
    expect(m).toEqual([
      entry("a", "Bruremarsj fra Lødingen", { noteSetId: "ns1", archiveNumber: "1", fileCount: 3, ...ola }),
    ])
  })

  it("offers nothing for a different song or an empty title", () => {
    expect(matchEntries(set, [entry("a", "Fresh")])).toEqual([])
    expect(matchEntries({ title: " ", arranger: [] }, [entry("a", "Fresh")])).toEqual([])
  })
})

describe("planEntryMatches", () => {
  const set = (noteSetId: string, title: string, extra: Partial<MatchSet> = {}): MatchSet => ({
    noteSetId,
    title,
    arranger: [],
    externalId: null,
    ...extra,
  })

  it("skips sets that already have an entry", () => {
    const m = planEntryMatches([set("ns1", "Fresh", { externalId: "x" })], [entry("a", "Fresh")])
    expect(m).toEqual([])
  })

  it("lets a later set with the same title and arranger follow the first one in the run", () => {
    const ola = { arranger: ["Ola Nordmann"] }
    const m = planEntryMatches([set("ns1", "Fresh", ola), set("ns2", "FRESH!", ola)], [])
    expect(m).toEqual([{ noteSetId: "ns2", candidates: [], suggested: null, sameAs: "ns1" }])
  })

  it("does not pair two sets in the run on the title alone", () => {
    const m = planEntryMatches([set("ns1", "Fresh"), set("ns2", "Fresh", { arranger: ["Ola Nordmann"] })], [])
    expect(m).toEqual([])
  })

  it("does not pair two sets in the run with different arrangers", () => {
    const m = planEntryMatches(
      [set("ns1", "Fresh", { arranger: ["Ola Nordmann"] }), set("ns2", "Fresh", { arranger: ["Kari Hansen"] })],
      [],
    )
    expect(m).toEqual([])
  })

  it("never offers a set the entry it made itself", () => {
    const m = planEntryMatches([set("ns1", "Fresh")], [entry("a", "Fresh", { noteSetId: "ns1" })])
    expect(m).toEqual([])
  })

  it("asks about a sure match instead of adding to it", () => {
    const ola = { arranger: ["Ola Nordmann"] }
    const [m] = planEntryMatches([set("ns1", "Fresh", ola)], [entry("a", "Fresh", { arranger: "Nordmann, Ola" })])
    expect(m).toEqual({
      noteSetId: "ns1",
      candidates: [entry("a", "Fresh", { arranger: "Nordmann, Ola" })],
      suggested: "a",
      sameAs: null,
    })
  })

  it("suggests a new entry when the best candidate is another arrangement", () => {
    const ours = set("ns1", "Fresh", { arranger: ["Ola Nordmann"] })
    const [other] = planEntryMatches([ours], [entry("a", "Fresh", { arranger: "Kari Hansen" })])
    expect(other).toMatchObject({ suggested: null, candidates: [{ externalId: "a" }] })
    // An entry with no arranger is still suggested, and comes before the other arrangement.
    const [mixed] = planEntryMatches(
      [ours],
      [entry("a", "Fresh", { arranger: "Kari Hansen" }), entry("b", "Fresh")],
    )
    expect(mixed.suggested).toBe("b")
  })
})
