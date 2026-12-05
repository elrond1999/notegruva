import { describe, expect, it } from "vitest"
import { voiceNameId } from "./voice-names.js"
import { findSameSetVoices, parseVoiceName, sameVoice, suggestLibraryNames, voiceMeant } from "./voice-similar.js"

const mallets = { name: "mallet percussion", key: "", voice: 1 }
const perc1 = { instrument: { name: "percussion", key: "", voice: 1 }, heading: "Percussion I (Snare Drum, Bass Drum)" }
const perc2 = { instrument: { name: "percussion", key: "", voice: 2 }, heading: "Percussion II" }
const trumpet1 = { instrument: { name: "trumpet", key: "Bb", voice: 1 }, heading: "1st Bb Trumpet" }

describe("parseVoiceName", () => {
  it("reads one voice, and nothing for none or several", () => {
    expect(parseVoiceName("Perc. 1")).toEqual({ name: "percussion", key: "", voice: 1 })
    expect(parseVoiceName("Euphonium B.C.")).toEqual({ name: "euphonium", key: "", voice: 1, clef: "bass" })
    expect(parseVoiceName("1st & 2nd Horn in F")).toBeNull()
    expect(parseVoiceName("  ")).toBeNull()
  })
})

describe("sameVoice", () => {
  it("tells voices apart by key or clef only when both have one", () => {
    expect(sameVoice({ name: "trumpet", key: "", voice: 1 }, trumpet1.instrument)).toBe(true)
    expect(sameVoice({ name: "trumpet", key: "B♭", voice: 1 }, trumpet1.instrument)).toBe(true)
    expect(sameVoice({ name: "horn", key: "Eb", voice: 1 }, { name: "horn", key: "F", voice: 1 })).toBe(false)
    expect(sameVoice({ name: "baritone", clef: "treble" }, { name: "baritone", clef: "bass" })).toBe(false)
    expect(sameVoice(perc1.instrument, perc2.instrument)).toBe(false)
  })
})

describe("findSameSetVoices", () => {
  it("finds the voice the parser reads the new name as", () => {
    expect(findSameSetVoices("Percussion I", mallets, [perc1, perc2, trumpet1])).toEqual([perc1])
    expect(findSameSetVoices("Slagverk 1", mallets, [perc1, perc2])).toEqual([perc1])
  })

  it("finds a voice shown under the same text, whatever the case and punctuation", () => {
    const bells = { instrument: { name: "bells", key: "", voice: 1 }, heading: "Klokkespill / Bells" }
    expect(findSameSetVoices("klokkespill bells", mallets, [bells])).toEqual([bells])
  })

  it("finds nothing when the name is a better name for the same voice", () => {
    expect(findSameSetVoices("Trompet 1", trumpet1.instrument, [perc1, perc2])).toEqual([])
    expect(findSameSetVoices("Mallets", mallets, [perc1, perc2])).toEqual([])
  })

  it("finds a later voice of a row with several, and counts the row once for its text", () => {
    const line = "1st & 2nd Horns"
    const horn1 = { instrument: { name: "horn", key: "F", voice: 1 }, heading: line }
    const horn2 = { instrument: { name: "horn", key: "F", voice: 2 }, heading: line }
    expect(findSameSetVoices("Horn 2", mallets, [horn1, horn2])).toEqual([horn2])
    expect(findSameSetVoices(line, mallets, [horn1, horn2])).toEqual([horn1])
  })

  it("leaves out a row with the renamed voice's own id", () => {
    const self = { name: "clarinet", key: "Bb", voice: 1 }
    const sameId = { instrument: self, heading: "1st Clarinet" }
    expect(findSameSetVoices("1st Clarinet", self, [sameId])).toEqual([])
  })

  it("puts the voice with the same key first", () => {
    const tenor = { instrument: { name: "saxophone", key: "Bb", voice: 2 }, heading: "2nd Tenor Sax" }
    const alto = { instrument: { name: "saxophone", key: "Eb", voice: 2 }, heading: "2nd Alto Sax" }
    const self = { name: "clarinet", key: "Bb", voice: 2 }
    expect(findSameSetVoices("Eb Saxophone 2", self, [tenor, alto]).map((v) => v.heading)).toEqual(["2nd Alto Sax"])
    expect(findSameSetVoices("Saxophone 2", self, [tenor, alto])).toHaveLength(2)
  })
})

describe("voiceMeant", () => {
  it("keeps the renamed voice's key when the name reads as that voice", () => {
    expect(voiceMeant("Trompet 1", trumpet1.instrument)).toEqual(trumpet1.instrument)
    expect(voiceMeant("Percussion I", mallets)).toEqual(perc1.instrument)
  })
})

describe("suggestLibraryNames", () => {
  const p1 = voiceNameId({ name: "percussion", key: "", voice: 1 })
  const library = [
    { [p1]: "Slagverk 1", [voiceNameId({ name: "percussion", key: "", voice: 2 })]: "Slagverk 2" },
    { [p1]: "Slagverk 1" },
    { [p1]: "Perc 1" },
  ]

  it("offers the names other sets gave the voice, most used first", () => {
    expect(suggestLibraryNames("Percussion 1", voiceMeant("Percussion 1", mallets), library)).toEqual([
      { name: "Slagverk 1", sets: 2 },
      { name: "Perc 1", sets: 1 },
    ])
  })

  it("offers nothing when the name is already one of them", () => {
    expect(suggestLibraryNames("Slagverk  1", perc1.instrument, library)).toEqual([])
  })

  it("falls back to the renamed voice when the parser reads no voice", () => {
    expect(voiceMeant("Lilletromme", perc1.instrument)).toEqual(perc1.instrument)
    expect(suggestLibraryNames("Lilletromme", voiceMeant("Lilletromme", perc1.instrument), library)).toHaveLength(2)
  })

  it("counts a name stored under several voice ids of one set once", () => {
    const clarinet = { name: "clarinet", key: "Bb", voice: 1 }
    const both = [{ [voiceNameId(clarinet)]: "Klarinett 1", [voiceNameId({ name: "clarinet", key: "", voice: 1 })]: "Klarinett 1" }]
    expect(suggestLibraryNames("Clarinet 1", clarinet, both)).toEqual([{ name: "Klarinett 1", sets: 1 }])
  })
})
