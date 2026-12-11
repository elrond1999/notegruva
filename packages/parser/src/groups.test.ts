import { describe, it, expect } from "vitest"
import {
  INSTRUMENT_GROUPS,
  INSTRUMENT_TO_GROUP,
  getInstrumentGroup,
  getInstrumentGroupDefinition,
  isSharedPart,
  sharedPartName,
  sharedPartNames,
} from "./groups.js"
import { getCanonicalInstrumentNames } from "./instruments.js"

describe("INSTRUMENT_GROUPS", () => {
  it("contains 15 groups", () => {
    expect(INSTRUMENT_GROUPS).toHaveLength(14)
  })

  it("has unique keys", () => {
    const keys = INSTRUMENT_GROUPS.map((g) => g.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it("has monotonically increasing sort order", () => {
    for (let i = 1; i < INSTRUMENT_GROUPS.length; i++) {
      expect(INSTRUMENT_GROUPS[i].sortOrder).toBeGreaterThan(INSTRUMENT_GROUPS[i - 1].sortOrder)
    }
  })
})

describe("INSTRUMENT_TO_GROUP", () => {
  it("maps every canonical instrument to a group", () => {
    const canonicals = getCanonicalInstrumentNames()
    for (const name of canonicals) {
      expect(INSTRUMENT_TO_GROUP[name]).toBeDefined()
    }
  })

  it("only references valid group keys", () => {
    const validKeys = new Set(INSTRUMENT_GROUPS.map((g) => g.key))
    for (const [instrument, group] of Object.entries(INSTRUMENT_TO_GROUP)) {
      expect(validKeys.has(group)).toBe(true)
    }
  })
})

describe("getInstrumentGroup", () => {
  it("returns correct group for known instruments", () => {
    expect(getInstrumentGroup("flute")).toBe("floyte")
    expect(getInstrumentGroup("piccolo")).toBe("floyte")
    expect(getInstrumentGroup("trumpet")).toBe("kornett-trompet")
    expect(getInstrumentGroup("cornet")).toBe("kornett-trompet")
    expect(getInstrumentGroup("flugelhorn")).toBe("kornett-trompet")
    expect(getInstrumentGroup("horn")).toBe("horn")
    expect(getInstrumentGroup("tenor horn")).toBe("horn")
    expect(getInstrumentGroup("trombone")).toBe("trombone")
    expect(getInstrumentGroup("bass trombone")).toBe("trombone")
    expect(getInstrumentGroup("percussion")).toBe("slagverk")
    expect(getInstrumentGroup("timpani")).toBe("slagverk")
    expect(getInstrumentGroup("piano")).toBe("annet")
    expect(getInstrumentGroup("bass clarinet")).toBe("bass-klarinett")
    expect(getInstrumentGroup("clarinet")).toBe("klarinett")
    expect(getInstrumentGroup("baritone")).toBe("baryton-euphonium")
    expect(getInstrumentGroup("euphonium")).toBe("baryton-euphonium")
    expect(getInstrumentGroup("tuba")).toBe("tuba-bass")
  })

  it("puts the tenor drums of a drumline with percussion and the synthesizer next to piano", () => {
    expect(getInstrumentGroup("tenor drums")).toBe("slagverk")
    expect(getInstrumentGroup("synthesizer")).toBe("annet")
  })

  it("returns ikke-instrument for unknown instruments", () => {
    expect(getInstrumentGroup("unknown thing")).toBe("ikke-instrument")
    expect(getInstrumentGroup("")).toBe("ikke-instrument")
  })
})

describe("shared parts", () => {
  it("names a shared part by its instruments, in label order", () => {
    expect(sharedPartName(["trombone", "baritone", "bassoon"])).toBe("trombone+baritone+bassoon")
    expect(sharedPartName(["cornet", "trumpet", "cornet"])).toBe("cornet+trumpet")
    expect(sharedPartNames("trombone+baritone+bassoon")).toEqual(["trombone", "baritone", "bassoon"])
    expect(sharedPartNames("trombone")).toEqual(["trombone"])
  })

  it("tells a shared part from a plain one", () => {
    expect(isSharedPart("oboe+bells")).toBe(true)
    expect(isSharedPart("oboe")).toBe(false)
    // No plain name holds the sign, so the two can never be one voice.
    for (const name of getCanonicalInstrumentNames()) expect(isSharedPart(name)).toBe(false)
  })

  it("puts a shared part in the group of the first instrument named", () => {
    expect(getInstrumentGroup("oboe+bells")).toBe("obo")
    expect(getInstrumentGroup("trombone+baritone+bassoon")).toBe("trombone")
    expect(getInstrumentGroup("flute+piccolo")).toBe("floyte")
    expect(getInstrumentGroup("bells+oboe")).toBe("slagverk")
  })
})

describe("getInstrumentGroupDefinition", () => {
  it("returns definition for valid key", () => {
    const def = getInstrumentGroupDefinition("floyte")
    expect(def.key).toBe("floyte")
    expect(def.displayName).toBe("Fløyte")
    expect(def.sortOrder).toBe(2)
  })

  it("falls back to ikke-instrument for unknown key", () => {
    const def = getInstrumentGroupDefinition("nonexistent" as "ikke-instrument")
    expect(def.key).toBe("ikke-instrument")
  })
})
