import { describe, expect, it } from "vitest"
import {
  countGatherSongs,
  gatherFits,
  gatherTextOf,
  gatherVerdict,
  indexGatherPage,
  needsGatherConfirmation,
  readGatherPick,
  type GatherText,
} from "./text-gather.js"

const page = (text: Partial<GatherText>) => indexGatherPage({ zone: [], numbered: [], margin: [], ...text })
const picks = (...texts: string[]) => texts.flatMap((t) => readGatherPick(t) ?? [])

describe("gatherFits", () => {
  it("finds a title as whole words in a line", () => {
    expect(gatherFits(page({ zone: ["Mambo - 2"] }), picks("MAMBO"))).toBe(true)
    expect(gatherFits(page({ zone: ["Mambolero"] }), picks("Mambo"))).toBe(false)
  })

  it("compares letters as titles do", () => {
    expect(gatherFits(page({ zone: ["Vi GAR over sjo"] }), picks("Vi går over sjø"))).toBe(true)
  })

  it("asks for every picked text", () => {
    const p = page({ zone: ["Mambo", "Leonard Bernstein"] })
    expect(gatherFits(p, picks("Mambo", "Bernstein"))).toBe(true)
    expect(gatherFits(p, picks("Mambo", "Trumpet 1"))).toBe(false)
  })

  it("finds nothing for no text at all", () => {
    expect(readGatherPick(" -- ")).toBeNull()
    expect(gatherFits(page({ zone: ["Mambo"] }), [])).toBe(false)
  })

  it("finds a catalog number wherever it stands, but a title only in the zones", () => {
    const p = page({ numbered: ["012-3564-00 Goddess of Fire"] })
    expect(gatherFits(p, picks("012-3564-00"))).toBe(true)
    expect(gatherFits(p, picks("Goddess of Fire"))).toBe(false)
  })

  it("finds an order number up the margin, whatever its zeros", () => {
    const p = page({ margin: [{ text: "Ordrenummer 00049457 Kari Nordmann", side: "left" }] })
    expect(gatherFits(p, picks("Ordrenummer 000049457"))).toBe(true)
    expect(gatherFits(p, picks("Ordrenummer 000049458"))).toBe(false)
  })

  it("finds a title up the margin", () => {
    expect(gatherFits(page({ margin: [{ text: "Polar Express", side: "right" }] }), picks("Polar Express"))).toBe(true)
  })
})

describe("gatherTextOf", () => {
  it("leaves out a running title's page number", () => {
    expect(gatherTextOf("Mambo - 2")).toBe("Mambo")
    expect(gatherTextOf("2 - Polar Express")).toBe("Polar Express")
  })

  it("keeps numbers that belong to the text", () => {
    expect(gatherTextOf("Mambo No. 5")).toBe("Mambo No. 5")
    expect(gatherTextOf("012-3564-00")).toBe("012-3564-00")
  })
})

describe("gatherVerdict", () => {
  it.each(["Trumpet 1", "Allegro", "Arranged by John Moss"])("refuses %s alone", (text) => {
    expect(gatherVerdict(picks(text), 0)).toBe("weak")
  })

  it("takes an instrument as the second line", () => {
    expect(gatherVerdict(picks("Mambo", "Trumpet 1"), 3)).toBe("ok")
  })

  it("asks for one more line above three other songs", () => {
    expect(gatherVerdict(picks("Christmas"), 4)).toBe("common")
  })
})

describe("countGatherSongs", () => {
  it("counts other sets, and unsorted titles read at least twice", () => {
    expect(
      countGatherSongs({
        setTitles: ["Polar Express", null],
        unsortedTitles: ["Sleigh Ride", "Sleigh Ride", "Read Once Only", "Trumpet 1"],
        own: ["Christmas"],
      }),
    ).toBe(3)
  })

  it("does not count the song itself, nor a set twice", () => {
    expect(
      countGatherSongs({
        setTitles: ["Polar Express"],
        unsortedTitles: ["Mambo", "Mambo", "Polar Express", "Polar Express"],
        own: ["Mambo"],
      }),
    ).toBe(1)
  })
})

describe("needsGatherConfirmation", () => {
  it("asks above 20 pages or one other set", () => {
    expect(needsGatherConfirmation({ pages: 20, sets: 1 })).toBe(false)
    expect(needsGatherConfirmation({ pages: 21, sets: 0 })).toBe(true)
    expect(needsGatherConfirmation({ pages: 2, sets: 2 })).toBe(true)
  })
})
