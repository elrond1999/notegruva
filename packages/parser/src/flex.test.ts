import { describe, expect, it } from "vitest"
import { compareFlexParts, flexPartNumber, flexPartTitle, readFlexPart } from "./flex.js"
import { parse } from "./parse.js"

describe("readFlexPart", () => {
  it.each([
    ["Part 3 in F", "3"],
    ["PART 3", "3"],
    ["Part l in Bb", "1"],
    ["Part 1, Bb", "1"],
    ["Part 7a in C (opt.)", "7"],
    ["Part 7 - 2", "7"],
    ["3 in C", "3"],
    ["3 in Eb ((2nd) Alto Saxophone / (1st) Eb Horn)", "3"],
    ["4 in B♭", "4"],
    ["Super Part in F", "super"],
    ["Superpart", "super"],
    ["Soloist 2", "solo 2"],
    ["Aspirant Solo 2 in Eb", "solo 2"],
    ["Aspirant Solo 3 Bb (TC)", "solo 3"],
  ])("reads %s", (line, part) => {
    expect(readFlexPart(["Evening Song", line, "F Horn"])).toBe(part)
  })

  it.each([
    "Part of your world",
    "Part 12",
    "Part 1 of 3",
    "3 in C major swing",
    "3 in a row",
    "Departure in C",
    "12 in C",
    "1 in Concert",
    "Soloist",
    "Aspirant Solo slagverk",
  ])("does not read %s", (line) => {
    expect(readFlexPart([line])).toBeUndefined()
  })

  it("gives none when the page prints two parts, as a flex score does", () => {
    expect(readFlexPart(["Part 1 in C", "Part 2 in Bb"])).toBeUndefined()
    expect(readFlexPart(["Part 1 in C", "PART 1"])).toBe("1")
  })

  it("looks only at the top of the page", () => {
    expect(readFlexPart(["Part 3 in F"], [0.1])).toBe("3")
    expect(readFlexPart(["Part 3 in F"], [0.6])).toBeUndefined()
  })
})

describe("flex part names", () => {
  it("prints a part as its publisher does", () => {
    expect(["4", "super", "solo 1"].map(flexPartTitle)).toEqual(["Part 4", "Super Part", "Soloist 1"])
  })

  it("numbers only the numbered parts", () => {
    expect(["4", "super", "solo 1"].map(flexPartNumber)).toEqual([4, undefined, undefined])
  })

  it("sorts the extras last", () => {
    expect(["solo 2", "super", "7", "solo 1", "1"].sort(compareFlexParts)).toEqual(["1", "7", "super", "solo 1", "solo 2"])
  })
})

describe("parse", () => {
  it("keeps the part beside the instrument", () => {
    const result = parse("Evening Song\nF Horn\nPart 4 in F")
    expect(result.instruments[0]).toMatchObject({ name: "horn", key: "F" })
    expect(result.flexPart).toBe("4")
  })

  it("reads a part with a comma before its key", () => {
    const result = parse("Evening Song\nPart 1, Bb")
    expect(result.instruments[0]).toMatchObject({ name: "part 1", key: "Bb", label: "Part 1 in Bb" })
    expect(result.flexPart).toBe("1")
  })

  it("leaves other pages without one", () => {
    expect(parse("Evening Song\nF Horn 1")).not.toHaveProperty("flexPart")
  })
})
