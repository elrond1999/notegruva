import { describe, expect, it } from "vitest"
import {
  customVoiceName,
  dropMergedVoices,
  normalizeVoiceName,
  parseVoiceNameId,
  readVoiceNames,
  voiceNameId,
  voicesOfRow,
} from "./voice-names.js"

describe("voiceNameId", () => {
  it("joins name, key, voice and clef, with defaults for the missing ones", () => {
    expect(voiceNameId({ name: "percussion", key: "", voice: 1 })).toBe("percussion||1|")
    expect(voiceNameId({ name: "percussion" })).toBe("percussion||1|")
    expect(voiceNameId({ name: "euphonium", key: "", voice: 0, clef: "bass" })).toBe("euphonium||0|bass")
  })
})

describe("readVoiceNames", () => {
  it("keeps string names and drops anything else", () => {
    expect(readVoiceNames({ a: "Percussion I", b: 3, c: " " })).toEqual({ a: "Percussion I" })
    expect(readVoiceNames(null)).toEqual({})
    expect(readVoiceNames(["x"])).toEqual({})
  })
})

describe("normalizeVoiceName", () => {
  it("trims and collapses spaces, and reads empty as a reset", () => {
    expect(normalizeVoiceName("  Percussion   I ")).toBe("Percussion I")
    expect(normalizeVoiceName("   ")).toBeNull()
  })
})

describe("customVoiceName", () => {
  it("finds the rename of the same voice only", () => {
    const names = { [voiceNameId({ name: "percussion", key: "", voice: 1 })]: "Percussion I" }
    expect(customVoiceName(names, { name: "percussion", key: "", voice: 1 })).toBe("Percussion I")
    expect(customVoiceName(names, { name: "percussion", key: "", voice: 2 })).toBeNull()
  })
})

describe("parseVoiceNameId", () => {
  it("reads an id back into its fields, and nothing from a malformed one", () => {
    expect(parseVoiceNameId("trumpet|Bb|2|")).toEqual({ name: "trumpet", key: "Bb", voice: 2 })
    expect(parseVoiceNameId("euphonium||0|bass")).toEqual({ name: "euphonium", key: "", voice: 0, clef: "bass" })
    expect(parseVoiceNameId("other")).toBeNull()
    expect(parseVoiceNameId("x||one|")).toBeNull()
  })
})

describe("dropMergedVoices", () => {
  it("leaves out the expected voices merged into another one", () => {
    const mallets = { name: "mallet percussion", key: "", voice: 1, raw: "Mallet Percussion" }
    const perc = { name: "percussion", key: "", voice: 1, raw: "Percussion I" }
    const merged = { [voiceNameId(mallets)]: voiceNameId(perc) }
    expect(dropMergedVoices([mallets, perc], merged)).toEqual([perc])
    expect(dropMergedVoices([mallets, perc], {})).toEqual([mallets, perc])
    expect(dropMergedVoices(null, merged)).toBeNull()
  })
})

describe("voicesOfRow", () => {
  const horn = (voice: number, raw = "1st & 2nd Horns") => ({ name: "horn", key: "F", voice, raw, source: "overview" })

  it("takes every voice of the overview line, and no other line", () => {
    const expected = [horn(1), horn(2), horn(3, "3rd Horn")]
    expect(voicesOfRow(expected, horn(1))).toEqual(["horn|F|1|", "horn|F|2|"])
  })

  it("takes only the voice itself for a variant or a voice not expected", () => {
    const variant = { ...horn(1, ""), source: "overview-variant" }
    expect(voicesOfRow([variant, { ...variant, voice: 2 }], variant)).toEqual(["horn|F|1|"])
    expect(voicesOfRow([], horn(1))).toEqual(["horn|F|1|"])
  })
})
