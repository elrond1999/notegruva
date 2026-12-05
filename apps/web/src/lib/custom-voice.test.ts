import { describe, expect, it } from "vitest"
import {
  customVoiceName,
  isCustomVoice,
  isKnownVoiceName,
  resolveNewVoice,
  storedCustomVoice,
  topOcrLines,
  voiceGroupOf,
} from "./custom-voice.js"
import type { SetVoice } from "./voice-similar.js"

const voice = (name: string, key: string, n: number, heading: string, clef?: string): SetVoice => ({
  instrument: { name, key, voice: n, ...(clef ? { clef } : {}) },
  heading,
})

const SET: SetVoice[] = [
  voice("trumpet", "Bb", 1, "1st Bb Trumpet"),
  voice("trumpet", "Bb", 2, "2nd Bb Trumpet"),
  voice("tuba", "", 1, "Tuba"),
  voice("percussion", "", 1, "Slagverk 1"),
]

describe("isKnownVoiceName / isCustomVoice", () => {
  it("knows canonical instruments and shared parts of them", () => {
    expect(isKnownVoiceName("trumpet")).toBe(true)
    expect(isKnownVoiceName("cornet+trumpet")).toBe(true)
    expect(isKnownVoiceName("vocal")).toBe(true)
  })

  it("does not know a name a person typed", () => {
    expect(isKnownVoiceName("bass line reinforcement")).toBe(false)
    expect(isKnownVoiceName("")).toBe(false)
    expect(isCustomVoice({ name: "bass line reinforcement" })).toBe(true)
    expect(isCustomVoice({ name: "tuba" })).toBe(false)
  })
})

describe("voiceGroupOf", () => {
  it("takes a known instrument's section from its name, whatever is stored", () => {
    expect(voiceGroupOf({ name: "tuba", group: "floyte" })).toBe("tuba-bass")
    expect(voiceGroupOf({ name: "oboe+bells" })).toBe("obo")
  })

  it("takes a custom voice's section from the stored group", () => {
    expect(voiceGroupOf({ name: "bass line reinforcement", group: "tuba-bass" })).toBe("tuba-bass")
  })

  it("falls back to ikke-instrument with no group or a bad one", () => {
    expect(voiceGroupOf({ name: "rhythm guide" })).toBe("ikke-instrument")
    expect(voiceGroupOf({ name: "rhythm guide", group: "" })).toBe("ikke-instrument")
    expect(voiceGroupOf({ name: "rhythm guide", group: "strings" })).toBe("ikke-instrument")
  })

  it("knows the section of a part the parser names by its label", () => {
    expect(voiceGroupOf({ name: "bass line reinforcement" })).toBe("tuba-bass")
    expect(voiceGroupOf({ name: "bass line reinforcement", group: "annet" })).toBe("annet")
  })
})

describe("customVoiceName", () => {
  it("lower-cases, trims and collapses spaces", () => {
    expect(customVoiceName("  BASS  LINE Reinforcement ")).toBe("bass line reinforcement")
  })

  it("takes out the signs a voice id is built with", () => {
    expect(customVoiceName("Part 1 + 2 | Bb")).toBe("part 1 2 bb")
  })
})

describe("resolveNewVoice", () => {
  it("needs a name", () => {
    expect(resolveNewVoice({ name: "  ", group: "annet", voices: SET })).toEqual({ kind: "invalid", reason: "name" })
    expect(resolveNewVoice({ name: "+|", group: "annet", voices: SET })).toEqual({ kind: "invalid", reason: "name" })
  })

  it("makes a custom voice of a name the parser does not know", () => {
    expect(resolveNewVoice({ name: " RHYTHM  GUIDE ", group: "tuba-bass", voices: SET })).toEqual({
      kind: "custom",
      instrument: { name: "rhythm guide", key: "", voice: 1, label: "RHYTHM GUIDE", group: "tuba-bass" },
    })
  })

  it("makes the parser's voice of a part it names by its label, with its section", () => {
    const instrument = { name: "bass line reinforcement", key: "", voice: 1, label: "Bass Line Reinforcement" }
    expect(resolveNewVoice({ name: " BASS LINE  REINFORCEMENT ", voices: SET })).toEqual({
      kind: "custom",
      instrument: { ...instrument, group: "tuba-bass" },
    })
    // A chosen section wins.
    expect(resolveNewVoice({ name: "Bass Line Reinforcement - 2", group: "annet", voices: SET })).toEqual({
      kind: "custom",
      instrument: { ...instrument, group: "annet" },
    })
  })

  it("needs a section for a custom voice", () => {
    expect(resolveNewVoice({ name: "Rhythm Guide", voices: SET })).toEqual({ kind: "invalid", reason: "group" })
    expect(resolveNewVoice({ name: "Rhythm Guide", group: "strings", voices: SET })).toEqual({
      kind: "invalid",
      reason: "group",
    })
  })

  it("puts the page on a voice of the set the parser reads the name as", () => {
    const r = resolveNewVoice({ name: "Trompet 2", voices: SET })
    expect(r).toEqual({ kind: "existing", voice: SET[1] })
  })

  it("puts the page on a voice of the set shown under the same text", () => {
    expect(resolveNewVoice({ name: "slagverk 1", voices: SET })).toEqual({ kind: "existing", voice: SET[3] })
    const custom = voice("bass line reinforcement", "", 1, "Bass Line Reinforcement")
    expect(resolveNewVoice({ name: "bass line reinforcement!", voices: [...SET, custom] })).toEqual({
      kind: "existing",
      voice: custom,
    })
  })

  it("finds a custom voice a member renamed by its identity", () => {
    const renamed = voice("bass line reinforcement", "", 1, "Bassforsterkning")
    expect(resolveNewVoice({ name: "Bass Line Reinforcement", group: "annet", voices: [renamed] })).toEqual({
      kind: "existing",
      voice: renamed,
    })
  })

  it("gives a known instrument the set lacks its normal voice, with no section needed", () => {
    expect(resolveNewVoice({ name: "3rd Bb Trumpet", voices: SET })).toEqual({
      kind: "known",
      instrument: { name: "trumpet", key: "Bb", voice: 3 },
    })
  })

  it("keeps the typed text as the label of a shared part", () => {
    expect(resolveNewVoice({ name: "Oboe-Bells", voices: SET })).toEqual({
      kind: "known",
      instrument: { name: "oboe+bells", key: "", voice: 1, label: "Oboe-Bells" },
    })
  })

  it("reads an instrument out of a longer name, unless the person says it is its own voice", () => {
    const name = "Bass Line Reinforcement (Tuba)"
    expect(resolveNewVoice({ name, group: "tuba-bass", voices: SET })).toEqual({ kind: "existing", voice: SET[2] })
    expect(resolveNewVoice({ name, group: "tuba-bass", voices: SET, asTyped: true })).toEqual({
      kind: "custom",
      instrument: {
        name: "bass line reinforcement (tuba)",
        key: "",
        voice: 1,
        label: "Bass Line Reinforcement (Tuba)",
        group: "tuba-bass",
      },
    })
  })

  it("never makes a custom voice named exactly as an instrument", () => {
    expect(resolveNewVoice({ name: "Trumpet", group: "annet", voices: [], asTyped: true })).toEqual({
      kind: "known",
      instrument: { name: "trumpet", key: "", voice: 1 },
    })
  })
})

describe("storedCustomVoice", () => {
  const custom = { name: "bass line reinforcement", key: "", voice: 1 }

  it("is null for a voice the parser knows", () => {
    expect(storedCustomVoice({ name: "tuba" }, [{ name: "tuba", group: "tuba-bass" }])).toBeNull()
  })

  it("reads the label and the section stored for the voice", () => {
    const list = [
      { name: "tuba", key: "", voice: 1 },
      null,
      { ...custom, label: "Bass Line Reinforcement", group: "tuba-bass" },
    ]
    expect(storedCustomVoice(custom, list)).toEqual({ label: "Bass Line Reinforcement", group: "tuba-bass" })
  })

  it("is null when nothing is stored, and falls back on a bad group", () => {
    expect(storedCustomVoice(custom, [{ name: "other", key: "", voice: 1 }])).toBeNull()
    expect(storedCustomVoice(custom, [{ ...custom, group: "strings" }])).toEqual({ group: "ikke-instrument" })
  })
})

describe("topOcrLines", () => {
  it("gives the first lines from the top of the page", () => {
    const extract = {
      ocrText: "ignored",
      lines: [
        { text: "Allegro", centerY: 300, height: 10 },
        { text: "BASS LINE REINFORCEMENT", centerY: 40, height: 14 },
        { text: "Themes from Jurassic Park", centerY: 120, height: 30 },
        { text: "mf", centerY: 500, height: 8 },
      ],
    }
    expect(topOcrLines(extract)).toEqual(["BASS LINE REINFORCEMENT", "Themes from Jurassic Park", "Allegro"])
    expect(topOcrLines(extract, 1)).toEqual(["BASS LINE REINFORCEMENT"])
  })

  it("reads the unfiltered lines when the filtered ones are empty, without the noise", () => {
    // Page 1 of the part in set 6Spjdm79JVYYfehz3Iy9q: the header was only
    // in rawLines, so the dialog had no name to offer.
    const extract = {
      ocrText: "",
      lines: [],
      rawLines: [
        { text: ">1> >", centerY: 600 },
        { text: "BASS LINE REINFORCEMENT", centerY: 440 },
        { text: "JURASSIC PARK", centerY: 300 },
        { text: "Themes from", centerY: 250 },
      ],
    }
    expect(topOcrLines(extract)).toEqual(["Themes from", "JURASSIC PARK", "BASS LINE REINFORCEMENT"])
  })

  it("skips page numbers, marks and repeats", () => {
    const lines = ["2", "A", "Tuba", "tuba", "  ", "Moderato"].map((text, i) => ({ text, centerY: i }))
    expect(topOcrLines({ lines })).toEqual(["Tuba", "Moderato"])
  })

  it("falls back to the plain text, and is empty with no OCR", () => {
    expect(topOcrLines({ ocrText: "Flex Part 1\nin Bb" })).toEqual(["Flex Part 1", "in Bb"])
    expect(topOcrLines(null)).toEqual([])
    expect(topOcrLines({ lines: "x" })).toEqual([])
  })
})
