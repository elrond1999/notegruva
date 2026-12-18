import { describe, expect, it } from "vitest"
import type { SyncChanges } from "./external-sync"
import { addedLine, joinNames, replacedLines, resyncCountLine, sentLine, whyText } from "./sync-changes-text"

const changes = (over: Partial<SyncChanges>): SyncChanges => ({ added: [], changed: [], unchanged: 0, held: [], ...over })

describe("whyText", () => {
  it("says the pages are the same when only the order is new", () => {
    expect(whyText({ reordered: true })).toBe("samme sider i ny rekkefølge")
    expect(whyText({ reordered: true, swapped: [2, 3] })).toBe(
      "samme sider i ny rekkefølge (side 2 og 3 har byttet plass)",
    )
  })

  it("names the pages that were edited, swapped for another scan, added or taken out", () => {
    expect(whyText({ edited: [2] })).toBe("side 2 er endret")
    expect(whyText({ edited: [2, 3, 5] })).toBe("side 2, 3 og 5 er endret")
    expect(whyText({ rescanned: [1] })).toBe("side 1 er byttet ut med en annen skanning")
    expect(whyText({ rescanned: [1, 2] })).toBe("side 1 og 2 er byttet ut med andre skanninger")
    expect(whyText({ added: [4] })).toBe("side 4 er ny")
    expect(whyText({ added: [4, 5] })).toBe("side 4 og 5 er nye")
    expect(whyText({ removed: 1 })).toBe("1 side er tatt ut")
    expect(whyText({ removed: 2 })).toBe("2 sider er tatt ut")
  })

  it("joins several changes of one voice", () => {
    expect(whyText({ edited: [2], added: [4] })).toBe("side 2 er endret, side 4 er ny")
    expect(whyText({ added: [3], reordered: true, swapped: [1, 2] })).toBe("side 3 er ny, side 1 og 2 har byttet plass")
    expect(whyText({ added: [4], reordered: true })).toBe("side 4 er ny, sidene har ny rekkefølge")
  })

  it("gives the page count for a file from before pages were recorded", () => {
    expect(whyText({ count: { now: 3, before: 2 } })).toBe("har nå 3 sider, filen i Styreportalen har 2")
    expect(whyText({ count: { now: 1, before: 2 } })).toBe("har nå 1 side, filen i Styreportalen har 2")
  })

  it("says so when it cannot tell which page", () => {
    expect(whyText({ unknown: true })).toBe("en eller flere sider er endret")
    expect(whyText({})).toBe("en eller flere sider er endret")
    expect(whyText(undefined)).toBe("en eller flere sider er endret")
  })

  it("names a renamed voice, alone or with its other changes", () => {
    expect(whyText({ renamed: true })).toBe("nytt filnavn")
    expect(whyText({ renamed: true, edited: [1] })).toBe("side 1 er endret, nytt filnavn")
    expect(whyText({ renamed: true, unknown: true })).toBe("en eller flere sider er endret, nytt filnavn")
  })
})

describe("replacedLines", () => {
  it("gives one line per reason, the voices that share it together", () => {
    const lines = replacedLines(
      changes({
        changed: ["flute 1", "clarinet Bb 2", "tuba"],
        why: { "flute 1": { reordered: true }, "clarinet Bb 2": { edited: [2] }, tuba: { reordered: true } },
        names: { "flute 1": "Fløyte 1", "clarinet Bb 2": "Klarinett 2" },
      }),
    )
    expect(lines).toEqual([
      { names: ["Fløyte 1", "tuba"], reason: "samme sider i ny rekkefølge" },
      { names: ["Klarinett 2"], reason: "side 2 er endret" },
    ])
  })

  it("reads the score by its name", () => {
    expect(replacedLines(changes({ changed: ["score"], why: { score: { added: [3] } } }))).toEqual([
      { names: ["Partitur"], reason: "side 3 er ny" },
    ])
  })

  it("has no lines for a check stored before the reasons were", () => {
    expect(replacedLines(changes({ changed: ["flute 1"] }))).toBeNull()
  })
})

describe("the lines around the list", () => {
  it("names the new voices of a re-sync", () => {
    expect(addedLine(changes({ added: ["horn F 3"], names: { "horn F 3": "Horn 3" } }))).toBe("Ny stemme: Horn 3.")
    expect(addedLine(changes({ added: ["horn F 3", "tuba", "score"] }))).toBe("Nye stemmer: horn F 3, tuba og Partitur.")
    expect(addedLine(changes({}))).toBeNull()
  })

  it("counts what goes up and what stays", () => {
    expect(resyncCountLine(changes({ changed: ["a"], unchanged: 23 }))).toBe(
      "Bare endringene lastes opp (1 fil). 23 stemmer er uendret og blir liggende.",
    )
    expect(resyncCountLine(changes({ changed: ["a"], added: ["b"], unchanged: 1 }))).toBe(
      "Bare endringene lastes opp (2 filer). 1 stemme er uendret og blir liggende.",
    )
    expect(resyncCountLine(changes({ changed: ["a", "b"] }))).toBe("Bare endringene lastes opp (2 filer).")
  })

  it("keeps the count line of a first upload and of a check with no reasons", () => {
    expect(sentLine(changes({ added: ["a", "b"] }), 2, false)).toBe("Alle 2 filer lastes opp.")
    expect(sentLine(changes({ added: ["a"] }), 1, true)).toBe("Resten lastes opp (1 fil).")
    expect(sentLine(changes({ changed: ["a"], unchanged: 23 }), 1, false)).toBe(
      "Bare endringene lastes opp (1 fil: 1 erstattes med ny versjon). 23 stemmer er uendret og blir liggende.",
    )
    expect(sentLine(changes({ unchanged: 24 }), 0, false)).toBe("24 stemmer er uendret og blir liggende.")
  })

  it("joins names the Norwegian way", () => {
    expect(joinNames(["A"])).toBe("A")
    expect(joinNames(["A", "B"])).toBe("A og B")
    expect(joinNames(["A", "B", "C"])).toBe("A, B og C")
  })
})
