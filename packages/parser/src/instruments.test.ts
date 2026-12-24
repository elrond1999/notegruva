import { describe, it, expect } from "vitest"
import { getInstrumentAliases, hasVariableClef, isOptionalPart, JUNIOR_VOICE, matchInstruments, readCutLabel, SOLO_VOICE } from "./instruments.js"

describe("matchInstruments", () => {
  it.each([
    ["CFLUTE", "flute", "C", 1],
    ["BbCLARINET", "clarinet", "Bb", 1],
    ["2. BbCLARINET", "clarinet", "Bb", 2],
    ["BARITONSAX", "baritone sax", "", 1],
    ["o 2. HORN in F 1", "horn", "F", 2],
    ["1 e 7. A a0 1. TRUMPET 1 d 1 1 1", "trumpet", "", 1],
    ["PERCUSSIONI", "percussion", "", 1],
    ["PERCUSSIONII", "percussion", "", 2],
  ])("reads the OCR part header %s", (text, name, key, voice) => {
    const { entries } = matchInstruments([text], [0.1])
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ name, key, voice })
  })

  it.each(["(ASC", "(ASCAP", "(BMI", "(PRS"])("keeps a part after a truncated credit %s", (credit) => {
    const { entries } = matchInstruments(["A. COMPOSER " + credit, "CFLUTE", "Lively"])
    expect(entries).toMatchObject([{ name: "flute", key: "C" }])
  })

  it.each(["SCFLUTE", "BbCLARINETIST", "A story about CFLUTE"])(
    "leaves the fused name alone outside a part header: %s",
    (text) => {
      expect(matchInstruments([text]).entries).toEqual([])
    },
  )

  it("matches a simple instrument with part number", () => {
    const { entries } = matchInstruments(["Trumpet 2"])
    expect(entries).toEqual([{ name: "trumpet", key: "", voice: 2, raw: "Trumpet 2" }])
  })

  it("matches multi-word instrument", () => {
    const { entries } = matchInstruments(["Alto Sax 1"])
    expect(entries).toEqual([{ name: "alto sax", key: "", voice: 1, raw: "Alto Sax 1" }])
  })

  it("matches instrument without part number (defaults to 1)", () => {
    const { entries } = matchInstruments(["Flute"])
    expect(entries).toEqual([{ name: "flute", key: "", voice: 1, raw: "Flute" }])
  })

  it("expands 'Trombone 1, 2' into two entries", () => {
    const { entries } = matchInstruments(["Trombone 1, 2"])
    expect(entries).toEqual([
      { name: "trombone", key: "", voice: 1, raw: "Trombone 1, 2" },
      { name: "trombone", key: "", voice: 2, raw: "Trombone 1, 2" },
    ])
  })

  it("strips (opt.) from instrument lines", () => {
    const { entries } = matchInstruments(["Bells (opt.)"])
    expect(entries).toEqual([{ name: "bells", key: "", voice: 1, raw: "Bells (opt.)" }])
  })

  it("matches Norwegian instrument names", () => {
    const { entries } = matchInstruments(["Trompet 1"])
    expect(entries).toEqual([{ name: "trumpet", key: "", voice: 1, raw: "Trompet 1" }])
  })

  it("matches the Dutch part labels of a fanfare edition, with the '2e' ordinal", () => {
    // Labels from "Kleine Speelmuziek" (Molenaar), scanned 2026-11-16.
    const read = (label: string) => {
      const [e] = matchInstruments([label]).entries
      return e ? `${e.name}|${e.key}|${e.voice}` : null
    }
    expect(read("2e KLARINET Bb")).toBe("clarinet|Bb|2")
    expect(read("3e KLARINET Bb")).toBe("clarinet|Bb|3")
    expect(read("ALT KLARINET Eb")).toBe("alto clarinet|Eb|1")
    expect(read("FLUIT C")).toBe("flute|C|1")
    expect(read("HOBO")).toBe("oboe||1")
    expect(read("FAGOT C")).toBe("bassoon|C|1")
    expect(read("ALT SAXOFOON Eb")).toBe("alto sax|Eb|1")
    expect(read("Tenor Saxofoon")).toBe("tenor sax||1")
    expect(read("2e TROMPET Bb")).toBe("trumpet|Bb|2")
    expect(read("2e CORNET Bb")).toBe("cornet|Bb|2")
    expect(read("1e BUGEL Bb (FLUGELHORN I.)")).toBe("flugelhorn|Bb|1")
    expect(read("3 Hoorn E. (1 Cor)")).toBe("horn||1")
    expect(read("Bas Eb contreb. mib")).toBe("tuba|Eb|1")
    expect(read("Bas Bb contreb si")).toBe("tuba|Bb|1")
    expect(read("Eb BAS")).toBe("tuba|Eb|1")
    expect(read("BATTERIE")).toBe("drum set||1")
  })

  it("still reads a bare leading digit as a copy count, not a voice", () => {
    const { entries } = matchInstruments(["2 Trompet Bb"])
    expect(entries.map((e) => e.voice)).toEqual([1])
  })

  it("matches abbreviated instrument names", () => {
    const { entries } = matchInstruments(["Tpt. 3"])
    expect(entries).toEqual([{ name: "trumpet", key: "", voice: 3, raw: "Tpt. 3" }])
  })

  it("prefers longer alias match (french horn over horn)", () => {
    const { entries } = matchInstruments(["French Horn 1"])
    expect(entries).toEqual([{ name: "horn", key: "", voice: 1, raw: "French Horn 1" }])
  })

  it("matches horn when not prefixed by french", () => {
    const { entries } = matchInstruments(["Horn 2"])
    expect(entries).toEqual([{ name: "horn", key: "", voice: 2, raw: "Horn 2" }])
  })

  it("matches bass drum (does not collide with bass clarinet)", () => {
    const { entries } = matchInstruments(["Bass Drum"])
    expect(entries).toEqual([{ name: "bass drum", key: "", voice: 1, raw: "Bass Drum" }])
  })

  it("returns matchedIndices for matched lines", () => {
    const { entries, matchedIndices } = matchInstruments(["Title Line", "Trumpet 1", "Other text"])
    expect(entries.length).toBe(1)
    expect(matchedIndices.has(1)).toBe(true)
    expect(matchedIndices.has(0)).toBe(false)
  })

  it("skips empty lines", () => {
    const { entries } = matchInstruments(["", "Clarinet 1", ""])
    expect(entries).toEqual([{ name: "clarinet", key: "", voice: 1, raw: "Clarinet 1" }])
  })

  it("does not match instrument substring in unrelated words", () => {
    const { entries } = matchInstruments(["Copyright 2024"])
    expect(entries).toEqual([])
  })

  // Goddess of Fire (2026-12-16): "3 Toms" counts drums, it is no voice 3.
  it("does not read a count of things after the name as a voice", () => {
    expect(matchInstruments(["Auxiliary Percussion: 3 Toms, Vibes, Shaker"]).entries[0]).toMatchObject({ name: "percussion", voice: 1 })
    expect(matchInstruments(["Percussion 2"]).entries[0]).toMatchObject({ name: "percussion", voice: 2 })
  })

  it("matches percussion with Norwegian alias slagverk", () => {
    const { entries } = matchInstruments(["Slagverk"])
    expect(entries).toEqual([{ name: "percussion", key: "", voice: 1, raw: "Slagverk" }])
  })

  it("matches baritone t.c. and tags treble clef", () => {
    const { entries } = matchInstruments(["Baritone T.C. 1"])
    expect(entries).toEqual([
      { name: "baritone", key: "", voice: 1, raw: "Baritone T.C. 1", clef: "treble" },
    ])
  })

  describe("vocal 'kor' alias is whole-word only", () => {
    it("still matches a standalone choir label", () => {
      expect(matchInstruments(["Kor"]).entries).toEqual([
        { name: "vocal", key: "", voice: 1, raw: "Kor" },
      ])
      expect(matchInstruments(["Kor 1"]).entries[0]?.name).toBe("vocal")
    })

    it("does not match 'kor' inside the Norwegian band-instrumentation prose 'korpsbesetning'", () => {
      // "Arr. for fleksibel korpsbesetning" is an arranger credit ("arranged
      // for flexible band instrumentation") printed on most Norwegian covers.
      // "kor" (choir) must not match the start of "korps"/"korpsbesetning" and
      // tag the whole cover as a vocal part. OCR also commonly drops the 'p'.
      expect(matchInstruments(["korps"]).entries).toEqual([])
      expect(matchInstruments(["fleksibel korpsbesetning"]).entries).toEqual([])
      expect(matchInstruments(["eksibel korgsbsetning:"]).entries).toEqual([])
    })
  })

  describe("short aliases that start ordinary words are whole-word only", () => {
    it("still reads 'Hom', OCR's misread of 'Horn', as a horn label", () => {
      expect(matchInstruments(["Hom 2"]).entries[0]).toMatchObject({ name: "horn", voice: 2 })
      expect(matchInstruments(["Hom in F"]).entries[0]?.name).toBe("horn")
    })

    it("reads 'FHORN', OCR's 'F HORN' without the space, as a horn in F", () => {
      // The footer "A Home Alone Christmas - 4" used to make these pages horn
      // by luck; their real label lost the space.
      expect(matchInstruments(["FHORN 3 & 4"]).entries.map((e) => [e.name, e.key, e.voice])).toEqual([
        ["horn", "F", 3],
        ["horn", "F", 4],
      ])
    })

    it("does not read the title 'Home for Christmas' as a horn label", () => {
      // Seen 2026-11-17: "hom" matched the start of "Home", so 20 of 21
      // parts of Home for Christmas became horn 1, and the title was lost.
      expect(matchInstruments(["Home for Christmas"]).entries).toEqual([])
      expect(matchInstruments(["A HOME ALONE CHRISTMAS"]).entries).toEqual([])
    })

    it("still reads 'Sang' as a vocal part, but not the title 'Sangen fra Nord'", () => {
      expect(matchInstruments(["Sang"]).entries[0]?.name).toBe("vocal")
      expect(matchInstruments(["4. Sangen fra Nord"]).entries).toEqual([])
    })
  })

  describe("clef abbreviations on instrument labels", () => {
    it("recognises (B.C.) as bass clef", () => {
      const { entries } = matchInstruments(["Baritone (B.C.)"])
      expect(entries).toEqual([
        { name: "baritone", key: "", voice: 1, raw: "Baritone (B.C.)", clef: "bass" },
      ])
    })

    it("recognises (T.C.) as treble clef", () => {
      const { entries } = matchInstruments(["Baritone (T.C.)"])
      expect(entries).toEqual([
        { name: "baritone", key: "", voice: 1, raw: "Baritone (T.C.)", clef: "treble" },
      ])
    })

    // Goddess of Fire (2026-12-16): page 3 had no clef glyph read, so the
    // bare "TC" was its only clef and it fell into a row of its own.
    it("reads a bare capital TC / BC as the clef of a euphonium part", () => {
      const tc = matchInstruments(["Euphonium (Baritone) TC / p. 3"]).entries
      expect(tc).toMatchObject([{ name: "euphonium", voice: 1, clef: "treble", pageIndex: 3 }])
      const bc = matchInstruments(["Euphonium (Baritone) BC"]).entries
      expect(matchInstruments(["Baritone TC."]).entries).toMatchObject([{ name: "baritone", clef: "treble" }])
      expect(bc).toMatchObject([{ name: "euphonium", voice: 1, clef: "bass" }])
    })

    it("does not read a bare TC as a clef on a one-clef instrument", () => {
      const { entries } = matchInstruments(["Trumpet TC"])
      expect(entries[0]?.clef).toBeUndefined()
    })

    it("ignores trailing bare digit when clef came from parens (conductor-score noise)", () => {
      const { entries } = matchInstruments(["Baritone (B.C.) 2"])
      expect(entries).toEqual([
        { name: "baritone", key: "", voice: 1, raw: "Baritone (B.C.) 2", clef: "bass" },
      ])
    })

    it("still honours Roman numerals when clef came from parens", () => {
      const { entries } = matchInstruments(["Baritone (B.C.) II"])
      expect(entries).toEqual([
        { name: "baritone", key: "", voice: 2, raw: "Baritone (B.C.) II", clef: "bass" },
      ])
    })

    it("recognises bare T.C. alongside a transposition key", () => {
      const { entries } = matchInstruments(["Baritone Bb T.C."])
      expect(entries).toEqual([
        { name: "baritone", key: "Bb", voice: 1, raw: "Baritone Bb T.C.", clef: "treble" },
      ])
    })

    it("reads a written-out Treble Clef / Bass Clef outside parens", () => {
      // "World Parts" editions spell it out on page 1 and on the overview,
      // then print "T. C." on later pages; all must land in one voice.
      const tag = (line: string) => {
        const [e] = matchInstruments([line]).entries
        return `${e.name}|${e.key}|${e.voice}|${e.clef ?? ""}`
      }
      expect(tag("Bb TUBA Treble Clef")).toBe("tuba|Bb|1|treble")
      expect(tag("Bb Tuba T. C. - 2")).toBe("tuba|Bb|1|treble")
      expect(tag("BARITONE Bass Clef")).toBe("baritone||1|bass")
      // Bass is the tuba's normal clef, so only T.C. marks another edition.
      expect(tag("TUBA Bass Clef")).toBe("tuba||1|")
      expect(tag("Tuba B.C.")).toBe("tuba||1|")
      expect(tag("2 Tuba in Eb Treble Clef")).toBe("tuba|Eb|1|treble")
      expect(tag("3 Trombone in Bb Treble Clef")).toBe("trombone|Bb|1|treble")
    })

    it("does not confuse bass clarinet with a B.C. clef marker", () => {
      const { entries } = matchInstruments(["Bass Clarinet"])
      expect(entries).toEqual([
        { name: "bass clarinet", key: "", voice: 1, raw: "Bass Clarinet" },
      ])
    })
  })

  describe("new instruments", () => {
    it("matches cornet", () => {
      const { entries } = matchInstruments(["Cornet 2"])
      expect(entries).toEqual([{ name: "cornet", key: "", voice: 2, raw: "Cornet 2" }])
    })

    it("matches alto clarinet", () => {
      const { entries } = matchInstruments(["Alto Clarinet"])
      expect(entries).toEqual([{ name: "alto clarinet", key: "", voice: 1, raw: "Alto Clarinet" }])
    })

    it("matches string bass", () => {
      const { entries } = matchInstruments(["String Bass"])
      expect(entries).toEqual([{ name: "string bass", key: "", voice: 1, raw: "String Bass" }])
    })

    it("matches basses as tuba", () => {
      const { entries } = matchInstruments(["Basses"])
      expect(entries).toEqual([{ name: "tuba", key: "", voice: 1, raw: "Basses" }])
    })

    it("matches brass-band 'Eb Bass' / 'Bb Bass' as tuba with the key", () => {
      expect(matchInstruments(["Eb Bass (B.B.)"]).entries[0]).toMatchObject({ name: "tuba", key: "Eb" })
      expect(matchInstruments(["Bb Bass (B.B.)"]).entries[0]).toMatchObject({ name: "tuba", key: "Bb" })
    })

    it("matches 'B♭ Bass' / 'Bh Bass' (flat glyph or OCR's h) as tuba with the key", () => {
      expect(matchInstruments(["B♭ Bass B.C."]).entries[0]).toMatchObject({ name: "tuba", key: "Bb" })
      expect(matchInstruments(["Bh Bass B.C."]).entries[0]).toMatchObject({ name: "tuba", key: "Bb" })
      expect(matchInstruments(["E♭ Bass"]).entries[0]).toMatchObject({ name: "tuba", key: "Eb" })
      expect(matchInstruments(["Eh Bass"]).entries[0]).toMatchObject({ name: "tuba", key: "Eb" })
      expect(matchInstruments(["BBh Bass"]).entries[0]).toMatchObject({ name: "tuba", key: "Bb" })
      expect(matchInstruments(["Bas E♭"]).entries[0]).toMatchObject({ name: "tuba", key: "Eb" })
      expect(matchInstruments(["Bas Bh"]).entries[0]).toMatchObject({ name: "tuba", key: "Bb" })
      expect(matchInstruments(["B♭ Bass Clarinet"]).entries[0]).toMatchObject({ name: "bass clarinet" })
    })

    it("reads a key printed after the voice number", () => {
      expect(matchInstruments(["Horn 2 in F"]).entries[0]).toMatchObject({ name: "horn", key: "F", voice: 2 })
      expect(matchInstruments(["Klarinett 2 i Bb"]).entries[0]).toMatchObject({ name: "clarinet", key: "Bb", voice: 2 })
      expect(matchInstruments(["Trompet 1 in Bh"]).entries[0]).toMatchObject({ name: "trumpet", key: "Bb", voice: 1 })
      expect(matchInstruments(["Horn III Eb"]).entries[0]).toMatchObject({ name: "horn", key: "Eb", voice: 3 })
      // A bare letter there may be a clef glyph, not a key.
      expect(matchInstruments(["Trombone 1 F"]).entries[0]).toMatchObject({ name: "trombone", key: "", voice: 1 })
    })

    it("reads a dropped-flat 'B Bass' / 'E Bass' OCR back to Bb / Eb tuba", () => {
      // PaddleOCR routinely drops the ♭ glyph, leaving "B Bass" for "Bb Bass".
      // No B♮/E♮ brass-band bass exists, so recover the flat.
      expect(matchInstruments(["B Bass (B.B.)"]).entries[0]).toMatchObject({ name: "tuba", key: "Bb" })
      expect(matchInstruments(["E Bass (B.B.)"]).entries[0]).toMatchObject({ name: "tuba", key: "Eb" })
    })

    it("reads a lone B / E right before any instrument name as a dropped flat", () => {
      // Same OCR loss on every transposing part of The Great Locomotive Chase
      // (set 4AiMZ2mamfd97EJ2UltwG): without the key, "B Tuba T. C." shared
      // the plain Tuba's dedupe bucket and was folded into it.
      const tag = (line: string) => {
        const [e] = matchInstruments([line]).entries
        return `${e.name}|${e.key}|${e.voice}|${e.clef ?? ""}`
      }
      expect(tag("B Tuba T. C. - 3")).toBe("tuba|Bb|1|treble")
      expect(tag("B TROMBONE Treble Clef")).toBe("trombone|Bb|1|treble")
      expect(tag("2nd B TRUMPET")).toBe("trumpet|Bb|2|")
      expect(tag("B BASS CLARINET")).toBe("bass clarinet|Bb|1|")
      expect(tag("E BARITONE SAXOPHONE")).toBe("baritone sax|Eb|1|")
      expect(tag("4 B Tenor Saxophone")).toBe("tenor sax|Bb|1|")
    })

    it("leaves a plain label and a written key alone", () => {
      const tag = (line: string) => {
        const [e] = matchInstruments([line]).entries
        return `${e.name}|${e.key}|${e.voice}`
      }
      expect(tag("Tuba - 3")).toBe("tuba||1")
      expect(tag("Horn in E")).toBe("horn||1")
      expect(tag("Eb Alto Saxophone")).toBe("alto sax|Eb|1")
      expect(tag("1st Bb Clarinet")).toBe("clarinet|Bb|1")
    })

    it("does not treat a bare 'in B' on non-bass instruments as a flat", () => {
      // "Clarinet in A" / "Horn in E" are real natural-key parts — only the
      // brass-band bass idiom gets the dropped-flat recovery.
      expect(matchInstruments(["Clarinet in B 2"]).entries[0]).toMatchObject({ name: "clarinet", key: "" })
    })

    it("does not let the bare 'bass' alias steal compound bass instruments", () => {
      // Longest-first matching must keep these on their own canonical names.
      expect(matchInstruments(["Bass Clarinet"]).entries[0]).toMatchObject({ name: "bass clarinet" })
      expect(matchInstruments(["Bass Trombone"]).entries[0]).toMatchObject({ name: "bass trombone" })
      expect(matchInstruments(["Bass Drum"]).entries[0]).toMatchObject({ name: "bass drum" })
      expect(matchInstruments(["Bassoon"]).entries[0]).toMatchObject({ name: "bassoon" })
      expect(matchInstruments(["String Bass"]).entries[0]).toMatchObject({ name: "string bass" })
      expect(matchInstruments(["Bass Guitar"]).entries[0]).toMatchObject({ name: "electric bass" })
    })

    it("reads a part named by its label, not by an instrument", () => {
      // Hal Leonard's extra bass part (set 6Spjdm79JVYYfehz3Iy9q).
      const voice = { name: "bass line reinforcement", key: "", voice: 1, label: "Bass Line Reinforcement" }
      expect(matchInstruments(["BASS LINE REINFORCEMENT"]).entries).toEqual([{ ...voice, raw: "BASS LINE REINFORCEMENT" }])
      expect(matchInstruments(["Bass Line Reinforcement - 2"]).entries).toMatchObject([voice])
      // In the page's header only: the set's cover prints the same words
      // lower down as a selling point.
      const lines = ["Themes from JURASSIC PARK", "BASS LINE REINFORCEMENT"]
      expect(matchInstruments(lines, [0.08, 0.13]).entries).toMatchObject([voice])
      expect(matchInstruments(lines, [0.17, 0.45]).entries).toEqual([])
      // Not when the line says more.
      expect(matchInstruments(["Bass line reinforcement is a teaching aid"]).entries).toEqual([])
    })

    it("reads a flex part that names no instrument as a voice named by its label", () => {
      // Veni, Veni Emmanuel (set 3saEkEVOe70OGf1mjYVPx): "Part 6 in Eb" and the title, nothing else.
      expect(matchInstruments(["Part 6 in Eb", "Veni, Veni Emmanuel"], [0.04, 0.05]).entries).toMatchObject([
        { name: "part 6", key: "Eb", voice: 1, label: "Part 6 in Eb" },
      ])
      // Each transposition is its own voice.
      expect(matchInstruments(["Part 6 in Bb"]).entries).toMatchObject([{ name: "part 6", key: "Bb" }])
      expect(matchInstruments(["Part 6, Bb"]).entries).toMatchObject([
        { name: "part 6", key: "Bb", label: "Part 6 in Bb" },
      ])
      expect(matchInstruments(["Part 6, B.C. - 2"]).entries).toMatchObject([
        { name: "part 6", key: "", clef: "bass", label: "Part 6 B.C.", pageIndex: 2 },
      ])
      expect(matchInstruments(["Part 7a in C"]).entries).toMatchObject([{ name: "part 7a", key: "C", label: "Part 7a in C" }])
      // OCR's "l" for 1 and "h" for a flat; a later page without its key, with a page marker.
      expect(matchInstruments(["Part l in Bh"]).entries).toMatchObject([{ name: "part 1", key: "Bb" }])
      expect(matchInstruments(["Part 7 - 2"]).entries).toMatchObject([{ name: "part 7", key: "", pageIndex: 2, label: "Part 7" }])
      // An instrument on the page wins: the line is only the part's key there (Pie Jesu).
      expect(matchInstruments(["Pie Jesu", "Flute 2", "Part 1 in C"]).entries).toMatchObject([{ name: "flute", voice: 2 }])
      expect(matchInstruments(["Pie Jesu", "Flute 2", "Part 1 in C"]).entries).toHaveLength(1)
      // Not on a flex score's staves, not low on the page, not when the line says more.
      expect(matchInstruments(["PART 1", "PART 2", "PART 3"]).entries).toEqual([])
      expect(matchInstruments(["Veni", "Part 6 in Eb"], [0.05, 0.6]).entries).toEqual([])
      expect(matchInstruments(["Part of Your World"]).entries).toEqual([])
      expect(matchInstruments(["Part 2 in Bb Clarinet"]).entries[0]?.name).toBe("clarinet")
    })

    it("reads a numbered solo part that names no instrument as a voice named by its label", () => {
      expect(matchInstruments(["Aspirant Solo 2 in Eb", "Evening Song"], [0.04, 0.06]).entries).toMatchObject([
        { name: "soloist 2", key: "Eb", voice: 1, label: "Soloist 2 in Eb" },
      ])
      expect(matchInstruments(["Soloist 1 in C"]).entries).toMatchObject([{ name: "soloist 1", key: "C" }])
      expect(matchInstruments(["Aspirant Solo 3 Bb (TC)"]).entries).toMatchObject([{ name: "soloist 3", key: "Bb" }])
      expect(matchInstruments(["Aspirant Solo 3 C (BC)"]).entries).toMatchObject([{ name: "soloist 3", key: "C" }])
      // OCR glued the title to the label.
      expect(matchInstruments(["Aspirant Solo 1 in Bb Evening Song"]).entries).toMatchObject([
        { name: "soloist 1", key: "Bb", label: "Soloist 1 in Bb" },
      ])
      // The instrument on the page wins, and the part is stored beside it.
      expect(matchInstruments(["Aspirant Solo 2 in Eb", "Altsax"]).entries).toMatchObject([{ name: "alto sax" }])
      expect(matchInstruments(["Aspirant Solo", "Evening Song"]).entries).toEqual([])
    })

    it("matches a standalone bare 'Bass' marching-band label as tuba", () => {
      // Bill Moffit "Soundpower" part labels print the tuba as a lone "BASS".
      expect(matchInstruments(["BASS"]).entries).toEqual([
        { name: "tuba", key: "", voice: 1, raw: "BASS" },
      ])
      expect(matchInstruments(["Bass 2"]).entries[0]).toMatchObject({ name: "tuba", voice: 2 })
    })

    it("does not promote abbreviated 'Bass Cl.' / 'Bass Tbn.' labels to tuba", () => {
      // The standalone-bass fallback only fires when nothing else matched and
      // the whole label reads "bass" — abbreviated compound labels match their
      // own family first and must never become tuba.
      expect(matchInstruments(["Bass Cl."]).entries[0]?.name).not.toBe("tuba")
      expect(matchInstruments(["Bass Tbn."]).entries[0]?.name).not.toBe("tuba")
    })

    it("matches the rhythm-section 'El. Bass' part as electric bass, not tuba", () => {
      // The "el. bass" alias must win over the bare "bass" tuba alias.
      expect(matchInstruments(["El. Bass/Guitar/Keyboards"]).entries[0]).toMatchObject({ name: "electric bass" })
      expect(matchInstruments(["El.Bass"]).entries[0]).toMatchObject({ name: "electric bass" })
    })

    it("matches 'Perc' without a trailing dot as percussion", () => {
      expect(matchInstruments(["Perc 1"]).entries[0]).toMatchObject({ name: "percussion", voice: 1 })
      expect(matchInstruments(["Perc"]).entries[0]).toMatchObject({ name: "percussion" })
    })

    it("does not match conductor (conductor lines are ignored)", () => {
      const { entries } = matchInstruments(["Conductor"])
      expect(entries).toEqual([])
    })

    it("prefers alto clarinet over plain clarinet", () => {
      const { entries } = matchInstruments(["Alto Clarinet 1"])
      expect(entries[0].name).toBe("alto clarinet")
    })

    it("prefers bass clarinet over string bass", () => {
      const { entries } = matchInstruments(["Bass Clarinet"])
      expect(entries[0].name).toBe("bass clarinet")
    })
  })

  describe("overview listing format", () => {
    it("strips copy-count prefix and extracts key before instrument", () => {
      const { entries } = matchInstruments(["4- 1st Bb Clarinet"])
      expect(entries).toEqual([{ name: "clarinet", key: "Bb", voice: 1, raw: "1st Bb Clarinet" }])
    })

    it("extracts key from before-text when count prefix uses space", () => {
      const { entries } = matchInstruments(["1 Eb Clarinet"])
      expect(entries).toEqual([{ name: "clarinet", key: "Eb", voice: 1, raw: "Eb Clarinet" }])
    })

    it("strips count and extracts key + voice from before-text", () => {
      const { entries } = matchInstruments(["3-2nd Bb Cornet"])
      expect(entries).toEqual([{ name: "cornet", key: "Bb", voice: 2, raw: "2nd Bb Cornet" }])
    })

    it("handles space-dash-space separator", () => {
      const { entries } = matchInstruments(["4 - 2nd Bb Clarinet"])
      expect(entries).toEqual([{ name: "clarinet", key: "Bb", voice: 2, raw: "2nd Bb Clarinet" }])
    })

    it("extracts C key from before-text", () => {
      const { entries } = matchInstruments(["1 C Piccolo"])
      expect(entries).toEqual([{ name: "piccolo", key: "C", voice: 1, raw: "C Piccolo" }])
    })

    it("handles plural instrument names in listings", () => {
      // Multi-voice lines share the same raw — the UI merges them into a
      // single row since "1st & 2nd Oboes" represents one physical sheet
      // shared between both players.
      const { entries } = matchInstruments(["6-1st & 2nd Flutes"])
      expect(entries).toEqual([
        { name: "flute", key: "", voice: 1, raw: "1st & 2nd Flutes" },
        { name: "flute", key: "", voice: 2, raw: "1st & 2nd Flutes" },
      ])
    })

    it("extracts key from Horns in F after plural stripping", () => {
      const { entries } = matchInstruments(["2-1st & 2nd Horns in F"])
      expect(entries).toEqual([
        { name: "horn", key: "F", voice: 1, raw: "1st & 2nd Horns in F" },
        { name: "horn", key: "F", voice: 2, raw: "1st & 2nd Horns in F" },
      ])
    })

    it("drops the musician-count prefix from preserved raw", () => {
      const { entries } = matchInstruments(["6-1st & 2nd Flutes"])
      expect(entries.every((e) => !e.raw.startsWith("6"))).toBe(true)
      expect(entries.map((e) => e.raw)).toEqual(["1st & 2nd Flutes", "1st & 2nd Flutes"])
    })

    it("normalises a leading 'I' count prefix mis-read for '1' (space form)", () => {
      // Kendor overview lines come back with the leading "1" musician-count
      // mis-read as capital "I": "I Solo Trumpet", "I C Piccolo", "I String
      // Bass". Without normalisation the COUNT_PREFIX regex (digits only)
      // can't strip the prefix and the stored raw shows the letter "I" in
      // the UI, which reads like the parser didn't understand the line.
      expect(matchInstruments(["I Solo Trumpet"]).entries).toEqual([
        { name: "trumpet", key: "", voice: SOLO_VOICE, raw: "Solo Trumpet" },
      ])
      expect(matchInstruments(["I C Piccolo"]).entries).toEqual([
        { name: "piccolo", key: "C", voice: 1, raw: "C Piccolo" },
      ])
      expect(matchInstruments(["I String Bass"]).entries).toEqual([
        { name: "string bass", key: "", voice: 1, raw: "String Bass" },
      ])
    })

    it("normalises a leading 'I-' count prefix mis-read for '1-'", () => {
      // Hyphen-separated form ("I-1st Eb Alto Saxophone") and combined with
      // the lst-for-1st OCR wobble ("I-lst Eb Alto Saxophone").
      expect(matchInstruments(["I-1st Eb Alto Saxophone"]).entries).toEqual([
        { name: "alto sax", key: "Eb", voice: 1, raw: "1st Eb Alto Saxophone" },
      ])
      expect(matchInstruments(["I-lst Eb Alto Saxophone"]).entries).toEqual([
        { name: "alto sax", key: "Eb", voice: 1, raw: "1st Eb Alto Saxophone" },
      ])
    })

    it("leaves Roman numerals II / III at line start untouched", () => {
      // The normaliser must not eat a real Roman-numeral voice indicator —
      // "II" starts with "I" but the second character is another "I", not a
      // separator, so the negative-context lookahead skips it.
      expect(matchInstruments(["II Solo Cornet"]).entries[0]).toMatchObject({
        name: "cornet",
        voice: 2,
      })
      expect(matchInstruments(["III Trombone"]).entries[0]).toMatchObject({
        name: "trombone",
        voice: 3,
      })
    })
  })

  describe("transposition key extraction", () => {
    it("extracts Bb key from 'Trumpet Bb 2'", () => {
      const { entries } = matchInstruments(["Trumpet Bb 2"])
      expect(entries).toEqual([{ name: "trumpet", key: "Bb", voice: 2, raw: "Trumpet Bb 2" }])
    })

    it("extracts Bb key from 'Trumpet Bb 3'", () => {
      const { entries } = matchInstruments(["Trumpet Bb 3"])
      expect(entries).toEqual([{ name: "trumpet", key: "Bb", voice: 3, raw: "Trumpet Bb 3" }])
    })

    it("extracts key from 'Clarinet in Bb'", () => {
      const { entries } = matchInstruments(["Clarinet in Bb"])
      expect(entries).toEqual([{ name: "clarinet", key: "Bb", voice: 1, raw: "Clarinet in Bb" }])
    })

    it("extracts key from 'Clarinet in Eb 1'", () => {
      const { entries } = matchInstruments(["Clarinet in Eb 1"])
      expect(entries).toEqual([{ name: "clarinet", key: "Eb", voice: 1, raw: "Clarinet in Eb 1" }])
    })

    it("extracts F key from 'Horn in F 2'", () => {
      const { entries } = matchInstruments(["Horn in F 2"])
      expect(entries).toEqual([{ name: "horn", key: "F", voice: 2, raw: "Horn in F 2" }])
    })

    it("extracts F key from '1st F Horn' (alias-embedded key)", () => {
      // The "f horn" alias swallows the F when there's a voice prefix —
      // neither extractKey (anchored at position 0) nor findKeyInText
      // (scans before-text) sees it. Regression for A Starlit Fantasy
      // where 1st F Horn was collapsing onto 1st Eb Horn in voice-dedupe.
      const { entries } = matchInstruments(["1st F Horn"])
      expect(entries[0]).toMatchObject({ name: "horn", key: "F", voice: 1 })
    })

    it("extracts F key from '2nd F Horn' (alias-embedded key)", () => {
      const { entries } = matchInstruments(["2nd F Horn"])
      expect(entries[0]).toMatchObject({ name: "horn", key: "F", voice: 2 })
    })

    it("extracts Db key from 'Db Piccolo'", () => {
      // Db wasn't in KEY_PATTERNS, so "Db" fell through to "D" alias
      // (with `b` failing the word boundary), leaving key="". The piccolo
      // then collapsed onto a sibling C Piccolo in the same set.
      const { entries } = matchInstruments(["Db Piccolo"])
      expect(entries[0]).toMatchObject({ name: "piccolo", key: "Db", voice: 1 })
    })

    it("matches '1st Bb Corner' as cornet (OCR t→r wobble)", () => {
      // PaddleOCR reads the final "t" of "Cornet" as "r" in serif headers.
      // Without the wobble alias the whole page goes uncategorized.
      const { entries } = matchInstruments(["1st Bb Corner"])
      expect(entries[0]).toMatchObject({ name: "cornet", key: "Bb", voice: 1 })
    })

    it("extracts key with unicode flat symbol", () => {
      const { entries } = matchInstruments(["Trumpet B\u266D 1"])
      expect(entries).toEqual([{ name: "trumpet", key: "Bb", voice: 1, raw: "Trumpet B\u266D 1" }])
    })

    it("treats OCR-wobble 'Bh' as Bb", () => {
      const { entries } = matchInstruments(["1st Bh Cornet - 2"])
      expect(entries[0]).toMatchObject({ name: "cornet", key: "Bb", voice: 1 })
    })

    it("treats OCR-wobble 'Eh' as Eb", () => {
      const { entries } = matchInstruments(["Eh Clarinet"])
      expect(entries[0]).toMatchObject({ name: "clarinet", key: "Eb", voice: 1 })
    })

    it("treats OCR-wobble 'Ah' as Ab", () => {
      const { entries } = matchInstruments(["Ah Clarinet"])
      expect(entries[0]).toMatchObject({ name: "clarinet", key: "Ab", voice: 1 })
    })

    it("extracts Eb key from 'Alto Sax Eb'", () => {
      const { entries } = matchInstruments(["Alto Sax Eb"])
      expect(entries).toEqual([{ name: "alto sax", key: "Eb", voice: 1, raw: "Alto Sax Eb" }])
    })

    it("does not extract key when no key present", () => {
      const { entries } = matchInstruments(["Trumpet 1"])
      expect(entries[0].key).toBe("")
    })
  })

  describe("solo parts", () => {
    // "Et lys imot mørketida" (set xwAKftfzn4yBveZz9j6N4) ships a solo part
    // next to the ordinary parts of each instrument. Read as voice 1, "Solo
    // Clarinet Bb" was filed under "Clarinet in Bb 1".
    it.each([
      ["Solo Clarinet Bb", "clarinet", "Bb"],
      ["Solo Flute in C", "flute", "C"],
      ["Solo Alto Sax in Eb Et lys imot mørketida", "alto sax", "Eb"],
      ["Solo Trumpet Bb", "trumpet", "Bb"],
      ["Bb TRUMPET SOLO WITH CONCERT BAND", "trumpet", "Bb"],
      ["Vocal Solo", "vocal", ""],
      ["Vocal- or Instrumental Solo", "vocal", ""],
    ])("reads %s as the solo voice", (line, name, key) => {
      expect(matchInstruments([line]).entries[0]).toMatchObject({ name, key, voice: SOLO_VOICE })
    })

    it("keeps an ordinary part on voice 1", () => {
      expect(matchInstruments(["Clarinet in Bb 1"]).entries[0]).toMatchObject({ name: "clarinet", voice: 1 })
    })

    it("does not read 'soli' as solo", () => {
      expect(matchInstruments(["Trumpet soli"]).entries[0]).toMatchObject({ name: "trumpet", voice: 1 })
    })

    it("lets a voice number win over 'Solo'", () => {
      expect(matchInstruments(["Solo/1st Cornet"]).entries[0]).toMatchObject({ name: "cornet", voice: 1 })
      expect(matchInstruments(["Solo Clarinet 2"]).entries[0]).toMatchObject({ name: "clarinet", voice: 2 })
    })
  })

  describe("roman numeral voice detection", () => {
    it("parses Trumpet II as voice 2", () => {
      const { entries } = matchInstruments(["Trumpet II"])
      expect(entries[0].voice).toBe(2)
    })

    it("parses Horn III as voice 3", () => {
      const { entries } = matchInstruments(["Horn III"])
      expect(entries[0].voice).toBe(3)
    })

    it("parses Clarinet in Bb I as voice 1 with key Bb", () => {
      const { entries } = matchInstruments(["Clarinet in Bb I"])
      expect(entries[0]).toMatchObject({ voice: 1, key: "Bb" })
    })

    it("parses Trombone IV as voice 4", () => {
      const { entries } = matchInstruments(["Trombone IV"])
      expect(entries[0].voice).toBe(4)
    })
  })

  describe("ordinal voice detection", () => {
    it("parses '2nd Clarinet' as voice 2", () => {
      const { entries } = matchInstruments(["2nd Clarinet"])
      expect(entries[0].voice).toBe(2)
    })

    it("parses '1st Trumpet' as voice 1", () => {
      const { entries } = matchInstruments(["1st Trumpet"])
      expect(entries[0].voice).toBe(1)
    })

    it("parses 'First Horn' as voice 1", () => {
      const { entries } = matchInstruments(["First Horn"])
      expect(entries[0].voice).toBe(1)
    })

    it("parses 'Second Trombone' as voice 2", () => {
      const { entries } = matchInstruments(["Second Trombone"])
      expect(entries[0].voice).toBe(2)
    })
  })

  describe("position scoring", () => {
    it("scores high for top-of-page instrument", () => {
      const { entries } = matchInstruments(["Trumpet 1"], [0.1])
      expect(entries[0].score).toBeCloseTo(0.93, 2)
    })

    it("scores low for bottom-of-page instrument", () => {
      const { entries } = matchInstruments(["Trumpet 1"], [0.9])
      expect(entries[0].score).toBeCloseTo(0.37, 2)
    })

    it("leaves score undefined when no positions provided", () => {
      const { entries } = matchInstruments(["Trumpet 1"])
      expect(entries[0].score).toBeUndefined()
    })

    it("scores page with many instruments at ascending positions in descending order", () => {
      const instruments = [
        "Flute", "Oboe", "Clarinet", "Bassoon",
        "Trumpet", "Horn", "Trombone", "Tuba", "Percussion",
      ]
      const yPositions = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85]
      const { entries } = matchInstruments(instruments, yPositions)
      expect(entries).toHaveLength(9)
      for (let i = 1; i < entries.length; i++) {
        expect(entries[i].score!).toBeLessThan(entries[i - 1].score!)
      }
    })
  })

  describe("stacked-label suppression", () => {
    it("drops the lower of two labels stacked on a single shared staff", () => {
      // Mirrors a real band-score percussion layout: Cymbal A2 and Bass Drum
      // share one staff, so the OCR labels sit far closer together than the
      // staff-to-staff gap above them.
      const lines = [
        "Snare Drum",
        "Cymbal A2",
        "Bass Drum",
      ]
      const yPositions = [0.873, 0.910, 0.921]
      const { entries } = matchInstruments(lines, yPositions)
      expect(entries.map((e) => e.name)).toEqual(["snare drum", "cymbals"])
    })

    it("keeps both labels when the gap matches the median staff spacing", () => {
      const lines = ["Flute", "Oboe", "Clarinet"]
      const yPositions = [0.10, 0.20, 0.30]
      const { entries } = matchInstruments(lines, yPositions)
      expect(entries.map((e) => e.name)).toEqual(["flute", "oboe", "clarinet"])
    })

    it("does not drop labels when y-positions are missing", () => {
      // Not stacked right under each other: that would be one percussion
      // label block (see "percussion label block").
      const { entries } = matchInstruments(["Cymbal A2", "mf", "Bass Drum"])
      expect(entries.map((e) => e.name)).toEqual(["cymbals", "bass drum"])
    })

    it("keeps multi-column instrumentation rows intact", () => {
      // Back-cover instrumentation lists lay instruments out in 2–3 columns
      // at nearly identical y per row. Without row clustering, the median
      // adjacent gap collapses to the tiny intra-row column gaps and the
      // rule fires on legitimately separate rows — "3rd & 4th Horns in F"
      // gets dropped because it sits at the same y as "Bells & Cymbals" in
      // the column to its left. Each row needs to be treated as a unit and
      // the median computed on row-to-row spacing only.
      const lines = [
        "1st Trombone", "1st Eb Alto Saxophone", "Conductor",            // row at 0.74
        "2nd Trombone", "2nd Eb Alto Saxophone", "Solo Trumpet",         // row at 0.76
        "3rd Trombone", "Bb Tenor Saxophone", "C Piccolo",               // row at 0.78
        "1st & 2nd Horns in F", "Drums", "2nd Bb Clarinet",              // row at 0.80
        "Bells & Cymbals", "3rd & 4th Horns in F", "3rd Bb Clarinet",    // row at 0.82
      ]
      const yPositions = [
        0.740, 0.741, 0.742,
        0.760, 0.761, 0.762,
        0.780, 0.781, 0.782,
        0.800, 0.801, 0.802,
        0.820, 0.821, 0.822,
      ]
      const { entries } = matchInstruments(lines, yPositions)
      const hornVoices = entries
        .filter((e) => e.name === "horn")
        .map((e) => e.voice)
        .sort((a, b) => a - b)
      expect(hornVoices).toEqual([1, 2, 3, 4])
    })
  })

  describe("voice detection priority", () => {
    it("roman numeral wins over bare digit", () => {
      const { entries } = matchInstruments(["Trumpet II 3"])
      expect(entries[0].voice).toBe(2)
    })

    it("bare digit fallback still works", () => {
      const { entries } = matchInstruments(["Horn 2"])
      expect(entries[0].voice).toBe(2)
    })

    it("ordinal prefix beats trailing page-number digit", () => {
      // Common on part pages: "1st Bb Cornet - 2" means voice 1, page 2.
      const { entries } = matchInstruments(["1st Bb Cornet - 2"])
      expect(entries[0]).toMatchObject({ name: "cornet", key: "Bb", voice: 1 })
    })

    it("handles 3rd + trailing page number", () => {
      const { entries } = matchInstruments(["3rd Bb Clarinet - 2"])
      expect(entries[0]).toMatchObject({ name: "clarinet", key: "Bb", voice: 3 })
    })

    it("prefix ordinal before alias wins even when a digit follows the alias", () => {
      const { entries } = matchInstruments(["2nd Trumpet 3"])
      expect(entries[0].voice).toBe(2)
    })

    it("en-dash page-number separator is also stripped", () => {
      const { entries } = matchInstruments(["1st Bb Trumpet – 4"])
      expect(entries[0].voice).toBe(1)
    })

    it("ignores a single-digit page marker after the alias when no other signal exists", () => {
      // Just a part-page header with no voice label: "Baritone - 2" → voice 1.
      const { entries } = matchInstruments(["Baritone - 2"])
      expect(entries[0]).toMatchObject({ name: "baritone", voice: 1 })
    })

    it("reads OCR 'G' after Baritone as a treble-clef glyph, not a key", () => {
      // "Baritone ♩ - 2" often OCRs the treble clef as "G".
      const { entries } = matchInstruments(["Baritone G - 2"])
      expect(entries[0]).toMatchObject({ name: "baritone", key: "", voice: 1, clef: "treble" })
    })

    it("reads OCR 'G' with whitespace-only page separator as a treble-clef glyph", () => {
      // Dash between glyph and page number often goes missing in OCR.
      const { entries } = matchInstruments(["Baritone G   2"])
      expect(entries[0]).toMatchObject({ name: "baritone", key: "", voice: 1, clef: "treble" })
    })

    it("preserves the page number when a clef glyph absorbs it (Loch Lomond regression)", () => {
      // Real OCR on Loch Lomond's treble-clef baritone page 2: "Baritone G 2"
      // with no dash. The clef-glyph stripper used to swallow the "2" along
      // with the glyph, leaving pageIndex undefined — which then let voice-
      // dedupe collapse page 1 (no marker) and page 2 onto the same slot
      // primary. The digit after the glyph IS the page index.
      const { entries: tcBare } = matchInstruments(["Baritone G 2"])
      expect(tcBare[0]).toMatchObject({
        name: "baritone",
        voice: 1,
        clef: "treble",
        pageIndex: 2,
      })

      const { entries: tcDash } = matchInstruments(["Baritone G - 2"])
      expect(tcDash[0]).toMatchObject({
        name: "baritone",
        voice: 1,
        clef: "treble",
        pageIndex: 2,
      })

      // Bass-clef glyph variant — "Baritone 9 2" (bass spiral OCR'd as bare 9).
      const { entries: bcBare } = matchInstruments(["Baritone 9 2"])
      expect(bcBare[0]).toMatchObject({
        name: "baritone",
        voice: 1,
        clef: "bass",
        pageIndex: 2,
      })
    })

    it("leaves pageIndex undefined when the clef glyph stands alone", () => {
      // Glyph but no trailing page number — this is the first/only page.
      const { entries } = matchInstruments(["Baritone G"])
      expect(entries[0]).toMatchObject({ name: "baritone", voice: 1, clef: "treble" })
      expect(entries[0].pageIndex).toBeUndefined()
    })

    it("reads a bare ':' after Baritone as a bass-clef glyph (A Christmas Suite regression)", () => {
      // The glyph's two dots survive OCR but the spiral is lost entirely:
      // "Baritone :" on the B.C. part page. Without this, the page carried
      // no OCR clef and inherited the template detector's "c" misread.
      const { entries } = matchInstruments(["Baritone :"])
      expect(entries[0]).toMatchObject({ name: "baritone", key: "", voice: 1, clef: "bass" })
      expect(entries[0].pageIndex).toBeUndefined()
    })

    it("reads a bare ';' after Baritone as a bass-clef glyph", () => {
      const { entries } = matchInstruments(["Baritone ;"])
      expect(entries[0]).toMatchObject({ name: "baritone", voice: 1, clef: "bass" })
    })

    it("reads OCR '2.' / '2:' after Baritone as a bass-clef glyph, not a voice", () => {
      for (const header of ["Baritone 2. - 2", "Baritone 2: - 2", "Baritone 9: - 2"]) {
        const { entries } = matchInstruments([header])
        expect(entries[0]).toMatchObject({ name: "baritone", key: "", voice: 1, clef: "bass" })
      }
    })

    it("reads bare '9' after Baritone as a bass-clef glyph", () => {
      // Real OCR on part-page headers: the bass-clef spiral sometimes reads
      // as bare "9" with no trailing punctuation (seen on Christmas Joy /
      // Tempo I scans). Still a glyph, not a voice.
      for (const header of ["Baritone 9", "Baritone 9 - 2", "Baritone 9   2"]) {
        const { entries } = matchInstruments([header])
        expect(entries[0]).toMatchObject({ name: "baritone", key: "", voice: 1, clef: "bass" })
      }
    })

    it("leaves 'Horn in F - 2' alone (F is a key, not a clef glyph)", () => {
      // Glyph detection is restricted to instruments with T.C./B.C. variants.
      const { entries } = matchInstruments(["F Horn - 2"])
      expect(entries[0]).toMatchObject({ name: "horn", key: "F", voice: 1 })
    })

    it("reads '2:' / '3:' after Bassoon as a bass-clef glyph, not a voice", () => {
      // Real conductor-score OCR: "Bassoon 𝄢" → "Bassoon 3:" with the
      // glyph's dots and spiral dropped as digit+colon. The previous parser
      // happily read this as voice 3 and the overview ended up advertising
      // a non-existent voice on a single-voice bassoon part.
      // Bass is the bassoon's normal clef, so the entry carries none.
      for (const header of ["Bassoon 2:", "Bassoon 3:", "Bassoon 9:"]) {
        const { entries } = matchInstruments([header])
        expect(entries[0]).toMatchObject({ name: "bassoon", voice: 1 })
        expect(entries[0].clef).toBeUndefined()
      }
    })

    it("keeps a real voice number on Bassoon when there's no clef glyph", () => {
      // A bare "2" without trailing colon/period is a real voice number.
      const { entries } = matchInstruments(["Bassoon 2"])
      expect(entries[0]).toMatchObject({ name: "bassoon", voice: 2 })
    })

    it("strips trailing bass-clef glyph from Trombone left-column labels", () => {
      // Conductor-score line: "Trombone 𝄢" with OCR garble in front of
      // the glyph ("l 2:"), then again with a clean "Trombone 2:".
      for (const header of ["Trombone l 2:", "Trombone 2:", "Trombone 3:"]) {
        const { entries } = matchInstruments([header])
        expect(entries[0]).toMatchObject({ name: "trombone", voice: 1 })
        expect(entries[0].clef).toBeUndefined()
      }
    })

    it("reads an OCR accent on a plain vowel as the bare letter", () => {
      // "Álto Sax. 1" on the "In The Bleak Midwinter" score (2026-11-16).
      const { entries } = matchInstruments(["Álto Sax. 1"])
      expect(entries[0]).toMatchObject({ name: "alto sax", voice: 1 })
    })

    it("reads a cut and misread alto sax label", () => {
      // "Eb Alto Saxophone 2" on "A klezmer karnival", its left end cut off.
      const { entries } = matchInstruments(["Ito Saxophone 2"])
      expect(entries[0]).toMatchObject({ name: "alto sax", voice: 2 })
    })

    it("keeps the voice digit in front of a trailing bass-clef glyph", () => {
      // Score page of "Den store stjerna" (2026-11-16): the OCR read the
      // staff label "Trombone 2" plus its clef as "Trombone 2 2:". Stripping
      // the glyph must leave the "2" as the voice, or the entry folds into
      // Trombone 1 and the overview loses Trombone 2.
      const { entries } = matchInstruments(["Trombone 2 2:"])
      expect(entries[0]).toMatchObject({ name: "trombone", voice: 2 })
      expect(entries[0].clef).toBeUndefined()
    })

    it("preserves real Trombone voice numbers (no trailing colon)", () => {
      // "Trombone 1, 2" on a multi-voice overview line must yield both
      // voices — the glyph strip only fires on digit+punctuation.
      const { entries } = matchInstruments(["Trombone 1, 2"])
      expect(entries.map((e) => e.voice).sort()).toEqual([1, 2])
    })

    it("does not flip Tuba to treble when OCR emits a stray 'G'", () => {
      // Tuba is always bass clef. The treble-clef glyph pattern (G/6) is
      // gated off for BASS_CLEF_INSTRUMENTS so a misread can't steal the
      // clef stamp.
      const { entries } = matchInstruments(["Tuba G"])
      expect(entries[0]).toMatchObject({ name: "tuba", voice: 1 })
      expect(entries[0].clef).not.toBe("treble")
    })

    it("reads 'lst' as '1st' in multi-voice overview listings", () => {
      // OCR frequently renders the digit 1 as lowercase L; without this the
      // parser only finds "2nd" and drops voice 1, producing a spurious
      // single-voice row alongside the correctly-read listing.
      const { entries } = matchInstruments(["lst & 2nd Horns in F"])
      expect(entries.map((e) => e.voice).sort()).toEqual([1, 2])
    })
  })

  describe("page index extraction", () => {
    it("extracts pageIndex from trailing '- N' marker", () => {
      const { entries } = matchInstruments(["3rd Bb Clarinet - 2"])
      expect(entries[0]).toMatchObject({ name: "clarinet", key: "Bb", voice: 3, pageIndex: 2 })
    })

    it("extracts pageIndex from trailing '(N)' marker", () => {
      const { entries } = matchInstruments(["1st Trumpet (3)"])
      expect(entries[0]).toMatchObject({ name: "trumpet", voice: 1, pageIndex: 3 })
    })

    it("extracts pageIndex from trailing 'p. N' marker", () => {
      const { entries } = matchInstruments(["Horn in F p. 2"])
      expect(entries[0]).toMatchObject({ name: "horn", key: "F", voice: 1, pageIndex: 2 })
    })

    it("extracts pageIndex from trailing 'page N' marker", () => {
      const { entries } = matchInstruments(["Tuba page 2"])
      expect(entries[0]).toMatchObject({ name: "tuba", voice: 1, pageIndex: 2 })
    })

    it("leaves pageIndex undefined when no marker is present", () => {
      const { entries } = matchInstruments(["1st Bb Clarinet"])
      expect(entries[0].pageIndex).toBeUndefined()
    })

    it("treats 'Baritone - 2' as page 2 without consuming it as a voice", () => {
      const { entries } = matchInstruments(["Baritone - 2"])
      expect(entries[0]).toMatchObject({ name: "baritone", voice: 1, pageIndex: 2 })
    })
  })

  describe("percussion part headers", () => {
    it("reads 'Percussion 1 - 2' as a combined part covering voices 1 and 2, not page 2", () => {
      // Combined percussion parts are routine ("Percussion 1 - 2" on the
      // Christmas Eve Canon page of A Christmas Suite); the trailing digit
      // is the second voice, not a page marker.
      const { entries } = matchInstruments(["Percussion 1 - 2"])
      expect(entries.map((e) => e.voice).sort()).toEqual([1, 2])
      for (const e of entries) {
        expect(e.name).toBe("percussion")
        expect(e.pageIndex).toBeUndefined()
      }
    })

    it("reads a tight 'Percussion 1-2' range the same way", () => {
      const { entries } = matchInstruments(["Percussion 1-2"])
      expect(entries.map((e) => e.voice).sort()).toEqual([1, 2])
    })

    it("normalizes the 'Il' OCR misread after Percussion to Roman II", () => {
      // PaddleOCR renders "Percussion II:" as "Percussion Il:" (capital I +
      // lowercase L). Without normalization the token parses as no voice
      // signal and the part lands on voice 1.
      const { entries } = matchInstruments(["Percussion Il:"])
      expect(entries[0]).toMatchObject({ name: "percussion", voice: 2 })
    })

    it("leaves a clean 'Percussion I:' header at voice 1", () => {
      const { entries } = matchInstruments(["Percussion I:"])
      expect(entries[0]).toMatchObject({ name: "percussion", voice: 1 })
    })

    it("reads 'Mallet Percussion' as its own part, not percussion voice 1", () => {
      expect(matchInstruments(["3 Mallet Percussion"]).entries[0]).toMatchObject({
        name: "mallet percussion",
        voice: 1,
      })
      expect(matchInstruments(["MALLET PERCUSSION"]).entries[0]).toMatchObject({
        name: "mallet percussion",
      })
      expect(matchInstruments(["Mallet Perc. 2"]).entries[0]).toMatchObject({
        name: "mallet percussion",
        voice: 2,
      })
    })
  })

  describe("raw label cleanup on garbled overview lines", () => {
    it("starts the raw label at a mid-line copy-count marker, dropping merged OCR garbage", () => {
      // Multi-column instrumentation lists: bleed-through from the facing
      // column merges into the label's OCR box ("ugeathain HEARet  3-1st
      // Flute" from A Christmas Suite).
      const { entries } = matchInstruments(["ugeathain HEARet  3-1st Flute"])
      expect(entries[0]).toMatchObject({ name: "flute", voice: 1, raw: "1st Flute" })
    })

    it("does not truncate a label whose alias precedes trailing digits", () => {
      const { entries } = matchInstruments(["Trombone 1 - 2"])
      for (const e of entries) {
        expect(e.raw).toBe("Trombone 1 - 2")
      }
    })

    it("keeps stripping a line-leading copy count as before", () => {
      const { entries } = matchInstruments(["6-1st & 2nd Flutes"])
      expect(entries[0]?.raw).toBe("1st & 2nd Flutes")
    })
  })

  describe("compact clarinet abbreviations", () => {
    it("matches (B.Cl.) as bass clarinet, not clarinet", () => {
      const { entries } = matchInstruments(["(B.Cl.)"])
      expect(entries).toEqual([
        { name: "bass clarinet", key: "", voice: 1, raw: "(B.Cl.)" },
      ])
    })

    it("matches (A.Cl.) as alto clarinet", () => {
      const { entries } = matchInstruments(["(A.Cl.)"])
      expect(entries).toEqual([
        { name: "alto clarinet", key: "", voice: 1, raw: "(A.Cl.)" },
      ])
    })
  })

  describe("narrative text filtering", () => {
    it("skips prose lines from a cover letter", () => {
      const { entries } = matchInstruments([
        "\"organ-like\" tone at the Religioso. Deck the Halls is",
        "played in a smooth, flowing style. Jingle Bells has a",
      ])
      expect(entries).toEqual([])
    })

    it("keeps listing lines with a numeric prefix even when long", () => {
      const { entries } = matchInstruments(["2-1st & 2nd Horns in F"])
      expect(entries).toHaveLength(2)
      expect(entries[0].name).toBe("horn")
    })
  })

  describe("lines that name other parts (cues, with)", () => {
    it("never takes a part named after a cue or a 'with' as the page's part", () => {
      for (const line of [
        "Cue: Oboe Solo (St. Mute)",
        "Cue: Horn solo",
        "Cue Bass Cl.",
        "6 Cue: Horn 77",
        "# Cue: B. Cl.",
        "Cue: Hn. Solo 93",
        "CUES: Flute",
        "57 Solo w/Clarinets",
        "Play with Flutes",
      ]) {
        expect(matchInstruments([line]).entries, line).toEqual([])
      }
    })

    it("counts such a line as used, so it is never the title", () => {
      const { matchedIndices } = matchInstruments(["Cue: Oboe Solo (St. Mute)", "Aggressive!"])
      expect([...matchedIndices]).toEqual([0])
    })

    it("leaves a 'with' line that names no part free for the title", () => {
      const { matchedIndices } = matchInstruments(["Correlated with BEST IN CLASS Book 1"])
      expect(matchedIndices.size).toBe(0)
    })

    it("reads the label before the word and keeps the whole line as raw", () => {
      expect(matchInstruments(["Piano (with cues)"]).entries).toMatchObject([{ name: "piano", voice: 1 }])
      expect(matchInstruments(["Bb Trumpet Solo with Concert Band"]).entries).toMatchObject([
        { name: "trumpet", key: "Bb", voice: SOLO_VOICE, raw: "Bb Trumpet Solo with Concert Band" },
      ])
    })

    it("does not stop at a word that only starts with 'with'", () => {
      expect(matchInstruments(["Without Flute"]).entries).toMatchObject([{ name: "flute" }])
    })

    it("keeps the real header when the page also prints a cue", () => {
      const { entries } = matchInstruments(["Trombone", "Cue: Horn"])
      expect(entries).toMatchObject([{ name: "trombone" }])
    })
  })

  describe("tracklist filtering", () => {
    it("skips all-caps numbered tracklist entries like '4-JINGLE BELLS'", () => {
      const { entries } = matchInstruments(["4-JINGLE BELLS"])
      expect(entries).toEqual([])
    })

    it("skips all-caps tracklist with period separator", () => {
      const { entries } = matchInstruments(["4. JINGLE BELLS"])
      expect(entries).toEqual([])
    })

    it("skips all-caps tracklist with punctuation inside the title", () => {
      const { entries } = matchInstruments(["1-CHRISTMAS; THE JOY AND THE SPIRIT"])
      expect(entries).toEqual([])
    })

    it("keeps overview copy-count entries with mixed-case instrument names", () => {
      const { entries } = matchInstruments(["2-1st Trombone"])
      expect(entries).toHaveLength(1)
      expect(entries[0].name).toBe("trombone")
    })

    it("keeps baritone overview entries with mixed-case parenthetical", () => {
      const { entries } = matchInstruments(["2 Baritone (Bass Clef)"])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "baritone", voice: 1, clef: "bass" })
    })

    it("keeps OCR'd 'lst' overview entries (l for 1) with mixed-case instrument tail", () => {
      const { entries } = matchInstruments(["3-lst Bb Cornet"])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "cornet", key: "Bb" })
    })

    it("keeps short overview entries like '1 C Piccolo'", () => {
      const { entries } = matchInstruments(["1 C Piccolo"])
      expect(entries).toEqual([{ name: "piccolo", key: "C", voice: 1, raw: "C Piccolo" }])
    })
  })

  describe("multi-line parenthetical continuations", () => {
    it("merges a wrapped percussion listing into a single umbrella entry", () => {
      // Back-cover overview lists "3 Percussion I (snare drum, bass drum,
      // suspended cymbals, bell tree)" but the OCR splits it mid-paren.
      // The umbrella ("percussion") wins over the sub-instruments.
      const { entries, matchedIndices } = matchInstruments([
        "3 Percussion I (snare drum, bass",
        "drum, suspended cymbals, bell tree)",
      ])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "percussion", voice: 1 })
      expect(matchedIndices.has(0)).toBe(true)
      expect(matchedIndices.has(1)).toBe(true)
    })

    it("merges a three-line parenthetical", () => {
      const { entries, matchedIndices } = matchInstruments([
        "Percussion II (triangle,",
        "bells,",
        "timpani)",
      ])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "percussion", voice: 2 })
      expect(matchedIndices.has(0)).toBe(true)
      expect(matchedIndices.has(1)).toBe(true)
      expect(matchedIndices.has(2)).toBe(true)
    })

    it("prefers an umbrella alias over a sub-instrument alias on a single-line listing", () => {
      // Even without OCR wrapping, "Percussion I (snare drum, bass drum,
      // bell tree)" should match percussion, not snare drum.
      const { entries } = matchInstruments([
        "Percussion I (snare drum, bass drum, bell tree)",
      ])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "percussion", voice: 1 })
    })

    it("still matches a paren-only line like '(Eb Clarinet)' via the full-line fallback", () => {
      // When the prefix before '(' is empty, alias matching falls back to
      // the full line so genuine paren-wrapped labels still match.
      const { entries } = matchInstruments(["(Eb Clarinet)"])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "clarinet", key: "Eb" })
    })

    it("still extracts the clef from a Baritone (Bass Clef) parenthetical", () => {
      // The prefix-first preference shouldn't break the existing
      // disambiguator pattern — Baritone matches in the prefix, then
      // expandParts reads the bass clef from the parenthetical.
      const { entries } = matchInstruments(["2 Baritone (Bass Clef)"])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "baritone", voice: 1, clef: "bass" })
    })

    it("preserves parallel-column entries interleaved into an unclosed paren", () => {
      // The back-cover instrumentation list is laid out in three columns;
      // OCR linearizes by y-position so the wrapped tail of a Percussion II
      // parenthetical ends up sandwiched around column entries from adjacent
      // columns. The clarinet voices must survive as their own matches, the
      // umbrella as percussion voice 2, and the stranded mid-paren tail must
      // not surface as a fake `cymbals` / `timpani` entry.
      const { entries } = matchInstruments([
        "3 Percussion II (triangle, bells,",
        "4-1st Bb Clarinet",
        "chimes, vibes, suspended cymbal,",
        "4-2nd Bb Clarinet",
        "timpani)",
        "4-3rd Bb Clarinet",
      ])
      const names = entries.map((e) => `${e.name}:${e.voice}:${e.key}`)
      expect(names).toContain("percussion:2:")
      expect(names).toContain("clarinet:1:Bb")
      expect(names).toContain("clarinet:2:Bb")
      expect(names).toContain("clarinet:3:Bb")
      expect(names).not.toContain("cymbals:1:")
      expect(names).not.toContain("timpani:1:")
    })

    it("folds a paren-led continuation into the preceding umbrella line", () => {
      // "Percussion I" / "(Snare Drum, Bass Drum, ..., Bell Tree)" splits
      // the umbrella from its detail across two lines. The lookback merge
      // pulls them together so the umbrella wins, and the standalone
      // "(Snare Drum, ...)" doesn't surface as a sub-instrument fragment.
      const { entries } = matchInstruments([
        "Percussion I",
        "(Snare Drum, Bass Drum,",
        "Sus. Cym., Cymbals,",
        "Bell Tree)",
      ])
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ name: "percussion", voice: 1 })
    })

    // "The Great Locomotive Chase" (Belwin) instrumentation: three columns,
    // OCR lines sorted by y with their real Paddle centers and heights.
    // Without geometry the open "(" of Percussion II swallows the entries
    // of the two columns beside it until "Cabasa)".
    const threeColumns: Array<[string, number, number, number]> = [
      ["4 Percussion II (Suspended", 2885, 1711, 66],
      ["4 Horn in F", 1766, 1727, 68],
      ["| Conductor", 848, 1745, 65],
      ["Cymbal, Wind Chimes,", 2969, 1791, 66],
      ["4 Trombone", 1770, 1805, 68],
      ["8 C Flute", 804, 1821, 75],
      ["Anvil or Optional Brake", 2985, 1869, 67],
      ["2 Oboe", 782, 1899, 75],
      ["Drum, Crash Cymbals,", 2972, 1946, 63],
      ["Triangle, Train Whistle,", 2967, 2024, 63],
      ["4 Tuba", 1706, 2040, 66],
      ["Cabasa)", 2789, 2104, 68],
      ["3 Mallet Percussion", 1859, 2119, 68],
      ["2 Bb Bass Clarinet", 913, 2135, 66],
      ["(Marimba, Optional", 1997, 2196, 65],
      ["2 Bassoon", 816, 2211, 68],
      ["Xylophone, Chimes,", 2007, 2274, 65],
      ["4 Eb Alto Saxophone", 945, 2289, 67],
      ["Optional Bells)", 1942, 2351, 56],
      ["2 Bb Tenor Saxophone", 963, 2368, 68],
      ["Timpani", 1801, 2431, 63],
      ["2 Eb Baritone Saxophone", 1000, 2445, 68],
      ["3 Percussion I (Snare Drum,", 1978, 2507, 66],
      ["4 Ist Bb Trumpet", 903, 2523, 68],
      ["Bass Drum, Hi-Hat Cymbal) 2 Tuba in Bb Treble Clef", 2473, 2574, 78],
    ]
    const columnLines = threeColumns.map(([text]) => text)
    const columnGeometry = {
      centerX: threeColumns.map(([, x]) => x),
      centerY: threeColumns.map(([, , y]) => y),
      heights: threeColumns.map(([, , , h]) => h),
    }

    it("reads a multi-column list column by column when line geometry is known", () => {
      const { entries } = matchInstruments(columnLines, undefined, columnGeometry)
      const raw = (name: string, voice: number) =>
        entries.find((e) => e.name === name && e.voice === voice)?.raw
      expect(raw("percussion", 2)).toBe(
        "Percussion II (Suspended Cymbal, Wind Chimes, Anvil or Optional Brake Drum, Crash Cymbals, Triangle, Train Whistle, Cabasa)",
      )
      // Mallet Percussion is its own part; read as percussion voice 1 it
      // merged with Percussion I and lent its label to the Percussion I pages.
      expect(raw("mallet percussion", 1)).toBe(
        "Mallet Percussion (Marimba, Optional Xylophone, Chimes, Optional Bells)",
      )
      // OCR merged the tail of Percussion I with "2 Tuba in Bb Treble Clef"
      // from the column beside it; the tuba entry is split back off.
      expect(raw("percussion", 1)).toBe("Percussion I (Snare Drum, Bass Drum, Hi-Hat Cymbal)")
      expect(entries.some((e) => e.name === "tuba" && e.key === "Bb")).toBe(true)
      expect(raw("timpani", 1)).toBe("Timpani")
      const names = new Set(entries.map((e) => e.name))
      for (const name of ["horn", "trombone", "flute", "oboe", "tuba", "bass clarinet", "bassoon", "alto sax"]) {
        expect(names).toContain(name)
      }
      expect(entries.find((e) => e.name === "bass clarinet")?.raw).toBe("Bb Bass Clarinet")
      // The merged-column tuba keeps its written-out clef.
      expect(entries.find((e) => e.name === "tuba" && e.key === "Bb")?.clef).toBe("treble")
    })

    it("stops a never-closed paren at the next label further down the column", () => {
      // Conductor score: OCR read "Clarinet in Bb 1" plus a dynamic as
      // "Clarinet in B I (p". The next staff label is 3 line heights below,
      // too far to be a wrapped tail, so it stays its own entry.
      const { entries } = matchInstruments(
        ["Clarinet in B I (p", "Clarinet in B 2", "J mf", "Bass Clarinet"],
        undefined,
        {
          centerX: [288, 287, 486, 259],
          centerY: [882, 1039, 1094, 1347],
          heights: [48, 51, 69, 33],
        },
      )
      const names = entries.map((e) => `${e.name}:${e.voice}`)
      expect(names).toContain("clarinet:2")
      expect(names).toContain("bass clarinet:1")
    })

    it("merges across columns without geometry (y order only)", () => {
      const { entries } = matchInstruments(columnLines)
      const perc2 = entries.find((e) => e.name === "percussion" && e.voice === 2)
      expect(perc2?.raw).toContain("Horn in F")
    })
  })
})

describe("hasVariableClef", () => {
  it("is true only for instruments with T.C. and B.C. editions of a part", () => {
    expect(hasVariableClef("baritone")).toBe(true)
    expect(hasVariableClef("euphonium")).toBe(true)
    expect(hasVariableClef("tuba")).toBe(false)
    expect(hasVariableClef("trombone")).toBe(false)
    expect(hasVariableClef("trumpet")).toBe(false)
  })
})

describe("isOptionalPart", () => {
  it("detects the publisher's optional markers", () => {
    expect(isOptionalPart("Opt. SATB Choir")).toBe(true)
    expect(isOptionalPart("Piano (opt.)")).toBe(true)
    expect(isOptionalPart("Optional Bass Guitar")).toBe(true)
    expect(isOptionalPart("Strings ad lib.")).toBe(true)
    expect(isOptionalPart("Valgfri kor")).toBe(true)
  })

  it("leaves regular parts alone", () => {
    expect(isOptionalPart("Vocal- or Instrumental Solo")).toBe(false)
    expect(isOptionalPart("1st Bb Trumpet")).toBe(false)
    expect(isOptionalPart("Option Pad")).toBe(false)
    expect(isOptionalPart("")).toBe(false)
  })
})

describe("matchInstruments with Vision lines", () => {
  it("keeps the y-order join when lines have no centerX (synthetic centerY)", () => {
    // Unmatched Vision lines get an evenly spread centerY and no centerX;
    // the gap test must not cut a wrapped paren on those fake positions.
    const { entries } = matchInstruments(
      ["Percussion I (snare drum,", "bass drum, bell tree)"],
      undefined,
      { centerX: [undefined, undefined], centerY: [1000, 1600], heights: [60, 60] },
    )
    expect(entries).toHaveLength(1)
    expect(entries[0].raw).toBe("Percussion I (snare drum, bass drum, bell tree)")
  })
})

describe("shared parts: a label that names several instruments", () => {
  const one = (line: string) => matchInstruments([line]).entries

  it("reads a slash label as one part named by both, first name first", () => {
    expect(one("1st Bb Cornet/Trumpet")).toEqual([
      { name: "cornet+trumpet", key: "Bb", voice: 1, raw: "1st Bb Cornet/Trumpet", label: "1st Bb Cornet/Trumpet" },
    ])
    expect(one("2nd Bb Cornet/Trumpet")[0]).toMatchObject({ name: "cornet+trumpet", key: "Bb", voice: 2 })
  })

  it("takes the first instrument named, not the longest alias", () => {
    // Before: "Oboe-Bells" was filed as bells, "C Flute-Piccolo" as piccolo.
    expect(one("Oboe-Bells")[0]).toMatchObject({ name: "oboe+bells", voice: 1, label: "Oboe-Bells" })
    expect(one("Tuba/String Bass")[0]).toMatchObject({ name: "tuba+string bass" })
  })

  it("reads a list line that names two instruments as one shared part", () => {
    const [entry] = one("C Flute-Piccolo. . .. . .")
    expect(entry).toMatchObject({ name: "flute+piccolo", key: "C", voice: 1, label: "C Flute-Piccolo" })
    // The copy count of a list line stays out of the label.
    expect(one("3-1st Bb Cornet/Trumpet")[0]).toMatchObject({
      name: "cornet+trumpet",
      key: "Bb",
      voice: 1,
      label: "1st Bb Cornet/Trumpet",
    })
  })

  it("cuts a title that OCR glued on off the label", () => {
    expect(one("2nd Bb Cornet/Trumpet O Come, Little Children")[0]).toMatchObject({
      name: "cornet+trumpet",
      voice: 2,
      label: "2nd Bb Cornet/Trumpet",
    })
  })

  it("keeps a label with one instrument as it was", () => {
    expect(one("1st Bb Trumpet")).toEqual([{ name: "trumpet", key: "Bb", voice: 1, raw: "1st Bb Trumpet" }])
    expect(one("Bass Clarinet")).toEqual([{ name: "bass clarinet", key: "", voice: 1, raw: "Bass Clarinet" }])
    expect(one("Baritone Saxophone")[0].name).toBe("baritone sax")
    expect(one("Eb Bass / Bb Bass")[0].name).toBe("tuba")
    expect(one("Horn in F - 2")[0]).toMatchObject({ name: "horn", key: "F", voice: 1, pageIndex: 2 })
    expect(one("Flute 1 & 2").map((e) => e.name)).toEqual(["flute", "flute"])
  })

  it("does not join names that have words or only space between them", () => {
    expect(one("Flute with Piano")[0].name).toBe("flute")
    expect(one("1st Flute      1st Trombone")[0].label).toBeUndefined()
  })

  it("keeps a one-line percussion label as it was", () => {
    // An instrument list prints the same line, so page and list still agree.
    expect(one("BELLS, CYMBALS")).toEqual([{ name: "cymbals", key: "", voice: 1, raw: "BELLS, CYMBALS" }])
    expect(one("Percussion I (Snare Drum, Bass Drum)")[0]).toMatchObject({ name: "percussion", voice: 1 })
  })

  it("reads stacked label lines at the top of the page as one shared part", () => {
    const { entries, matchedIndices, distinctNames } = matchInstruments([
      "Trombones",
      "Baritone BC",
      "Bassoon",
      "A Snowy Christmas Day",
    ])
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      name: "trombone+baritone+bassoon",
      key: "",
      voice: 1,
      label: "Trombones / Baritone BC / Bassoon",
    })
    expect([...matchedIndices]).toEqual([0, 1, 2])
    expect(distinctNames).toBe(3)
  })

  it("follows the label's column when other text sits between its lines", () => {
    // Positions of a real page: the label is top left, the title and a stamp
    // are read in between (other columns).
    const lines = ["A Snowy Christmas Dag", "SANDEFJORD", "Trombones", "Baritone BC", "by Jerry Williams", "Bassoon"]
    const geometry = {
      centerX: [2095, 2826, 308, 318, 2929, 274],
      centerY: [254, 305, 310, 379, 388, 453],
      heights: [228, 77, 54, 64, 65, 47],
    }
    const y = geometry.centerY.map((v) => v / 4625)
    const { entries } = matchInstruments(lines, y, geometry)
    expect(entries.map((e) => e.name)).toEqual(["trombone+baritone+bassoon"])
    expect(entries[0].label).toBe("Trombones / Baritone BC / Bassoon")
  })

  it("leaves staff labels of a score apart (far from each other down the page)", () => {
    const lines = ["Flute", "Oboe", "Clarinet"]
    expect(matchInstruments(lines, [0.1, 0.2, 0.3]).entries.map((e) => e.name)).toEqual(["flute", "oboe", "clarinet"])
    const geometry = { centerX: [300, 300, 300], centerY: [400, 570, 740], heights: [46, 46, 46] }
    const y = geometry.centerY.map((v) => v / 4000)
    expect(matchInstruments(lines, y, geometry).entries.map((e) => e.name)).toEqual(["flute", "oboe", "clarinet"])
  })

  it("leaves an instrument list alone: many names, or lines with a copy count", () => {
    const list = ["Flute", "Oboe", "Bassoon", "Clarinet", "Alto Sax", "Trumpet", "Horn", "Trombone", "Tuba"]
    expect(matchInstruments(list).entries).toHaveLength(9)
    const counted = matchInstruments(["4-Flute", "2-Oboe", "1-Bassoon"]).entries
    expect(counted.map((e) => e.name)).toEqual(["flute", "oboe", "bassoon"])
  })

  it("does not fold a label when more than one other instrument is named below it", () => {
    const { entries } = matchInstruments(["Flute", "Oboe", "mf", "Clarinet", "p", "Horn"])
    expect(entries.map((e) => e.name)).toEqual(["flute", "oboe", "clarinet", "horn"])
  })

  it("does not start a label block below the top of the page", () => {
    const { entries } = matchInstruments(["Flute", "Oboe"], [0.5, 0.51])
    expect(entries.map((e) => e.name)).toEqual(["flute", "oboe"])
  })
})

describe("percussion label block", () => {
  it("reads a stacked list of percussion names with no umbrella as the percussion part", () => {
    const { entries } = matchInstruments(["Snare Drum", "Cymbals", "Bass Drum", "Sleigh Bells", "Temple Blocks"])
    expect(entries).toEqual([
      {
        name: "percussion",
        key: "",
        voice: 1,
        raw: "Snare Drum, Cymbals, Bass Drum, Sleigh Bells",
        equipment: ["snare drum", "cymbals", "bass drum", "bells"],
      },
    ])
  })

  it("gives the same voice whichever lines a cut edge left readable", () => {
    const voices = [
      ["Snare Drum", "Cymbals", "Bass Drum", "Sleigh Bells"],
      ["uare Drum", "Cymbals", "Bass Drum", "Sleigh Bells Temple Blocks"],
      ["re Drum", "Bass Drum", "Sleigh Bells"],
    ].map((lines) => matchInstruments(lines).entries.map((e) => `${e.name}|${e.voice}`))
    expect(voices).toEqual([["percussion|1"], ["percussion|1"], ["percussion|1"]])
  })

  it("keeps the staff captions further down out of the label", () => {
    // The label block top left, then the same names as captions in the music.
    const lines = ["Snare Drum", "Cymbals", "Bass Drum", "Sleigh Bells", "Snare Drum", "Bass Drum", "Sleigh Bells"]
    const geometry = {
      centerX: [339, 297, 333, 348, 344, 335, 354],
      centerY: [188, 266, 334, 403, 761, 825, 1090],
      heights: [64, 77, 65, 69, 54, 54, 67],
    }
    const y = geometry.centerY.map((v) => v / 4582)
    const { entries } = matchInstruments(lines, y, geometry)
    expect(entries[0]).toMatchObject({
      name: "percussion",
      voice: 1,
      raw: "Snare Drum, Cymbals, Bass Drum, Sleigh Bells",
    })
  })

  it("leaves a block under a Percussion umbrella to the umbrella", () => {
    const { entries } = matchInstruments(["Percussion I:", "Snare Drum", "Bass Drum"])
    expect(entries.map((e) => e.name)).toEqual(["percussion", "snare drum", "bass drum"])
  })

  it("leaves a single percussion name alone", () => {
    expect(matchInstruments(["Timpani"]).entries[0].name).toBe("timpani")
    expect(matchInstruments(["Bells", "Chimes (Opt. Bells)"]).entries.map((e) => e.name)).toEqual(["bells", "bells"])
  })

  it('reads "Page N - Percussion - Title" as page N of the part, not voice N', () => {
    const [entry] = matchInstruments(["Page 2 - Percussion - A Snowy Christmas Day"]).entries
    expect(entry).toMatchObject({ name: "percussion", voice: 1, pageIndex: 2 })
    expect(matchInstruments(["Side 3 - Klarinett 2"]).entries[0]).toMatchObject({
      name: "clarinet",
      voice: 2,
      pageIndex: 3,
    })
    // A voice number is still a voice.
    const [second] = matchInstruments(["2nd Trumpet"]).entries
    expect(second.voice).toBe(2)
    expect(second.pageIndex).toBeUndefined()
  })
})

describe("glued list lines: two rows of an instrument list read as one line", () => {
  // Themes from Jurassic Park (set 6Spjdm79JVYYfehz3Iy9q, 2026-11-11): the
  // top of its two-column list as OCR stored it (text, centerX, centerY,
  // height). The list prints a copy count before each name. Next to the
  // normal lines (about 80 px high) OCR returned two lines about 200 px high
  // that hold two stacked rows each. "4 - Bb Trumpet 2" and "1 - Conductor"
  // (printed above the flute) had no line of their own.
  const stored: Array<[string, number, number, number]> = [
    ["INSTRUMENTATION", 1657, 185, 72],
    ["4 - B Trumpet 1", 2002, 425, 80],
    ["4 - Bb Trumpet 1 4 - Bb Trumpet 2", 2007, 486, 202],
    ["8 - Flute 1 - Conductor", 1033, 496, 200],
    ["8 - Flute", 957, 552, 88],
    ["4 - F Horn", 1929, 658, 80],
    ["1 - Oboe", 972, 667, 86],
  ]
  const lines = stored.map(([text]) => text)
  const geometry = {
    centerX: stored.map((l) => l[1]),
    centerY: stored.map((l) => l[2]),
    heights: stored.map((l) => l[3]),
  }
  // The page is 3324 px high.
  const yPositions = stored.map((l) => l[2] / 3324)

  it("reads each row of the real list on its own, with no Trumpet 4", () => {
    for (const y of [undefined, yPositions]) {
      const { entries, matchedIndices } = matchInstruments(lines, y, geometry)
      expect(entries.map((e) => [e.name, e.key, e.voice, e.raw])).toEqual([
        ["trumpet", "Bb", 1, "B Trumpet 1"],
        ["trumpet", "Bb", 2, "Bb Trumpet 2"],
        ["flute", "", 1, "Flute"],
        ["horn", "F", 1, "F Horn"],
        ["oboe", "", 1, "Oboe"],
      ])
      expect([...matchedIndices].sort()).toEqual([1, 2, 3, 4, 5, 6])
    }
  })

  it("reads both rows when OCR gives only the glued line", () => {
    expect(matchInstruments(["4 - Bb Trumpet 1 4 - Bb Trumpet 2"]).entries).toEqual([
      { name: "trumpet", key: "Bb", voice: 1, raw: "Bb Trumpet 1" },
      { name: "trumpet", key: "Bb", voice: 2, raw: "Bb Trumpet 2" },
    ])
    expect(matchInstruments(["8 - Flute 1 - Conductor"]).entries).toEqual([
      { name: "flute", key: "", voice: 1, raw: "Flute" },
    ])
  })

  it("cuts two list columns read as one line", () => {
    const { entries } = matchInstruments(["4-1st Bb Clarinet 2-Oboe"])
    expect(entries.map((e) => [e.name, e.voice, e.raw])).toEqual([
      ["clarinet", 1, "1st Bb Clarinet"],
      ["oboe", 1, "Oboe"],
    ])
  })

  it("keeps a row once when two glued lines hold it", () => {
    const { entries } = matchInstruments(["2 - Oboe 2 - Bassoon", "2 - Bassoon 4 - Horn in F"])
    expect(entries.map((e) => e.name)).toEqual(["oboe", "bassoon", "horn"])
  })

  it("keeps the other rows of a cut line when one row is a cue of a longer label", () => {
    const { entries } = matchInstruments(["Clarinet 2", "2 - Cl. 2 2 - Bassoon"])
    expect(entries.map((e) => e.name)).toEqual(["clarinet", "bassoon"])
  })

  it("does not drop the glued rows as labels stacked on the row above", () => {
    // y as a share of the page: list rows 0.04 apart, the glued line half a
    // row below the row above it.
    const list = ["2 - Oboe", "4 - Bb Trumpet 1", "4 - Bb Trumpet 1 4 - Bb Trumpet 2", "2 - Bassoon", "4 - Horn in F"]
    const { entries } = matchInstruments(list, [0.1, 0.14, 0.155, 0.22, 0.26])
    expect(entries.map((e) => `${e.name} ${e.voice}`)).toEqual([
      "oboe 1",
      "trumpet 1",
      "trumpet 2",
      "bassoon 1",
      "horn 1",
    ])
  })

  it("leaves a line alone when the inner number is not a copy count", () => {
    // A page marker: a number after the hyphen.
    expect(matchInstruments(["4 - Trombone 1 - 2"]).entries).toEqual([
      { name: "trombone", key: "", voice: 1, raw: "Trombone 1 - 2", pageIndex: 2 },
    ])
    // A title after the name: no list entry after the hyphen.
    expect(matchInstruments(["2 - Trumpet 2 - Jingle Bells"]).entries).toMatchObject([
      { name: "trumpet", voice: 2 },
    ])
    // A part's own label has no copy count in front.
    expect(matchInstruments(["Flute 1 - Piccolo"]).entries).toMatchObject([
      { name: "flute+piccolo", voice: 1 },
    ])
    // Inside brackets it is the detail of one entry.
    expect(matchInstruments(["2 - Percussion (Snare Drum 1 - Bass Drum)"]).entries).toMatchObject([
      { name: "percussion", voice: 1 },
    ])
  })
})

describe("contrabass clarinet written in two words", () => {
  it("is not read as the bass clarinet inside it", () => {
    // Set INYEtGXDfGgNaAMVd95KU prints "Eb Contra Bass Clarinet" and "Bb Contra Bass Clarinet"
    // next to a "Bb Bass Clarinet" part.
    for (const label of ["Eb Contra Bass Clarinet", "Bb Contra-Bass Clarinet", "Kontrabass klarinett"]) {
      expect(matchInstruments([label]).entries.map((e) => e.name)).toEqual(["contrabass clarinet"])
    }
    expect(matchInstruments(["Bb Contra Bass Clarinet"]).entries).toMatchObject([
      { name: "contrabass clarinet", key: "Bb" },
    ])
    expect(matchInstruments(["Bb Bass Clarinet"]).entries.map((e) => e.name)).toEqual(["bass clarinet"])
  })

  it("reads a flat printed apart from its letter as the key", () => {
    // Set OaoNLHL0MI5nlZ2jaPsWK: "B b Contrabass Clarinet / p. 2" had no key and made
    // a third contrabass clarinet part beside the Bb and Eb ones.
    expect(matchInstruments(["B b Contrabass Clarinet / p. 2"]).entries).toMatchObject([
      { name: "contrabass clarinet", key: "Bb" },
    ])
    expect(matchInstruments(["E b Contrabass Clarinet"]).entries).toMatchObject([
      { name: "contrabass clarinet", key: "Eb" },
    ])
    expect(matchInstruments(["B b Bass Clarinet"]).entries).toMatchObject([{ name: "bass clarinet", key: "Bb" }])
  })
})

describe("readCutLabel: a label the scanner cut at the left edge", () => {
  it("names every instrument whose name ends the way the line begins", () => {
    // "B♭ CLARINET 3" with its left end cut off (set rgvFSS4Ao0BPPYCjjuIaz).
    expect(readCutLabel("LARINET 3")).toEqual({
      names: ["contrabass clarinet", "bass clarinet", "alto clarinet", "clarinet"],
      voice: 3,
    })
    expect(readCutLabel("ASSOON")).toEqual({ names: ["contrabassoon", "bassoon"] })
    expect(readCutLabel("LUTE 1")).toEqual({ names: ["alto flute", "flute"], voice: 1 })
    expect(readCutLabel("nare Drum")).toEqual({ names: ["snare drum"] })
  })

  it("reads what a label carries after the name", () => {
    expect(readCutLabel("larinets")?.voice).toBeUndefined()
    expect(readCutLabel("ROMBONE II")).toMatchObject({ voice: 2 })
    expect(readCutLabel("ROMBONE 2 - 2")).toMatchObject({ voice: 2, pageIndex: 2 })
    expect(readCutLabel("ARITONE T.C.")).toEqual({ names: ["baritone"], clef: "treble" })
    expect(readCutLabel("UPHONIUM B.C.")).toEqual({ names: ["euphonium"], clef: "bass" })
    expect(readCutLabel("ASSOON (opt.)")).toEqual({ names: ["contrabassoon", "bassoon"] })
    // A clef OCR read as a symbol.
    expect(readCutLabel("[bass-clef] ARITONE")).toEqual({ names: ["baritone"], clef: "bass" })
  })

  it("needs four letters of the name", () => {
    expect(readCutLabel("BOE")).toBeUndefined()
    expect(readCutLabel("E")).toBeUndefined()
    expect(readCutLabel("3")).toBeUndefined()
  })

  it("is not a line that says more than a label, or that names an instrument in full", () => {
    expect(readCutLabel("Soon and Very Soon")).toBeUndefined()
    expect(readCutLabel("larinette")).toBeUndefined()
    expect(readCutLabel("Theme From SPIDER-MAN")).toBeUndefined()
    // A full name is the parser's to read.
    expect(readCutLabel("B CLARINET 3")).toBeUndefined()
    expect(readCutLabel("CLARINET 2")).toBeUndefined()
    expect(readCutLabel("TENOR SAXOPHONE")).toBeUndefined()
    expect(readCutLabel("SAXOPHONE")).toBeUndefined()
    // The number in front belongs to the part that was not cut.
    expect(readCutLabel("2nd ROMBONE")).toBeUndefined()
  })

  it("reads a cut word in front of a family name the parser reads on its own", () => {
    // "Highlights From GREASE" (2026-11-22): the parser read both as a plain
    // saxophone, and the tenor page was hidden behind the baritone one.
    expect(readCutLabel("ARITONE SAXOPHONE")).toEqual({ names: ["baritone sax"], covers: "saxophone" })
    expect(readCutLabel("ENOR SAXOPHONE")).toEqual({ names: ["tenor sax"], covers: "saxophone" })
    expect(readCutLabel("LTO SAXOPHONE 2")).toEqual({ names: ["alto sax"], covers: "saxophone", voice: 2 })
    // Too little of the cut word left to say which.
    expect(readCutLabel("E SAXOPHONE")).toBeUndefined()
  })

  it("leaves a whole name the alias list does not hold alone", () => {
    expect(readCutLabel("Althorn")).toBeUndefined()
    expect(readCutLabel("Guitar")).toBeUndefined()
  })

  it("is not used by matchInstruments: the set decides which instrument it was", () => {
    expect(matchInstruments(["LARINET 3"]).entries).toEqual([])
  })
})

describe("labels of 2026-11-22 (Holiday Cheer)", () => {
  const read = (...lines: string[]) => matchInstruments(lines).entries.map((e) => [e.name, e.voice])

  it("reads an ordinal in capitals", () => {
    expect(read("2ND Bb TRUMPET")).toEqual([["trumpet", 2]])
    expect(read("3RD Bb CLARINET")).toEqual([["clarinet", 3]])
    expect(read("2ND HORN in F")).toEqual([["horn", 2]])
    expect(matchInstruments(["2ND Bb TRUMPET"]).entries[0].raw).toBe("2ND Bb TRUMPET")
    expect(read("2 Bb Trumpet")).toEqual([["trumpet", 1]])
  })

  it("does not take a quoted title as a label, with one of its marks lost too", () => {
    for (const line of [
      '"Silver Bells" 8',
      'Silver Bells" 8',
      "54 “Silver Bells",
      '253 Calmly (in one) "The Bells of Notre Dame (Reprise)"',
      'The Bells Of Notre Dame"',
      '4 Easy Three(= Silver Bells"',
    ]) {
      expect(read(line), line).toEqual([])
    }
  })

  it("still reads a label beside a quoted title", () => {
    expect(read('Tenor Sax "Vignett" Moderato')).toEqual([["tenor sax", 1]])
    expect(read('12 Trumpet in Bb 2 "Vignett" Moderato =96 6')).toEqual([["trumpet", 2]])
    expect(read('Perc. 1 "')).toEqual([["percussion", 1]])
    expect(read('"rash Cymbal, Suspended Cymbal')).not.toEqual([])
  })

  it("does not take a song title in the copyright block as a label", () => {
    const block = ["Copyright © 1945 by Producers Music", "All Rights Reserved", "SILVER BELLS", "from the Paramount Picture"]
    expect(read("TUBA", ...block)).toEqual([["tuba", 1]])
    // A label between the header's credits, and a stray © on a score page, are no block.
    expect(read("Music by ALAN MENKEN", "FLUTE", "Lyrics by STEPHEN SCHWARTZ")).toEqual([["flute", 1]])
    expect(read("lo (in C) © − 4 4", "Flute", "Waltz © $^{")).toEqual([["flute", 1]])
  })

  it("does not fold a cue below a tempo mark into the label", () => {
    const lines = ["Eb ALTO SAXOPHONE 1", "Slowly with tender emotion", "Cl. 2"]
    const geometry = { centerX: [486, 827, 548], centerY: [399, 490, 556], heights: [63, 62, 59] }
    const { entries } = matchInstruments(lines, geometry.centerY.map((y) => y / 4179), geometry)
    expect(entries[0]).toMatchObject({ name: "alto sax", key: "Eb", voice: 1 })
    expect(entries.map((e) => e.name)).not.toContain("alto sax+clarinet")
  })

  it("reads Convertible Bass Line as a part of its own", () => {
    expect(matchInstruments(["CONVERTIBLE BASS LINE"]).entries).toEqual([
      { name: "convertible bass line", key: "", voice: 1, label: "Convertible Bass Line", raw: "CONVERTIBLE BASS LINE" },
    ])
  })
})

describe("Norwegian and Dutch labels", () => {
  const read = (...lines: string[]) => matchInstruments(lines).entries.map((e) => [e.name, e.voice])

  it("reads a handwritten \"Klokke spill\" as bells", () => {
    expect(read("Klokke spill")).toEqual([["bells", 1]])
    expect(read("Klokkespill")).toEqual([["bells", 1]])
  })

  it("lists a known instrument's spellings, nothing for an unknown one", () => {
    expect(getInstrumentAliases("bells")).toContain("klokkespill")
    expect(getInstrumentAliases("timpani")).toContain("pauker")
    expect(getInstrumentAliases("kazoo")).toEqual([])
  })

  it("reads a number and a dot in front of the name as the part", () => {
    expect(read("2. Klarinett Bb")).toEqual([["clarinet", 2]])
    expect(read("3. Bb kornett")).toEqual([["cornet", 3]])
    expect(read("2. KLARINETT Bb")).toEqual([["clarinet", 2]])
    expect(read("1. og 2. horn")).toEqual([["horn", 1], ["horn", 2]])
    expect(matchInstruments(["2. KLARINETT - 2"]).entries[0]).toMatchObject({ voice: 2, pageIndex: 2 })
    expect(matchInstruments(["2. Klarinett Bb"]).entries[0].raw).toBe("2. Klarinett Bb")
  })

  it("reads the Norwegian and Dutch ordinals", () => {
    expect(read("2dre Trompet")).toEqual([["trumpet", 2]])
    expect(read("2nen Klarinett")).toEqual([["clarinet", 2]])
    expect(read("3DIE TROMBONE")).toEqual([["trombone", 3]])
    expect(read("2de KLARINET Bb")).toEqual([["clarinet", 2]])
    expect(read("1ste Trompet")).toEqual([["trumpet", 1]])
  })

  it("does not take a misread B♭ as a part number", () => {
    expect(read("3. Bass Clarinet")).toEqual([["bass clarinet", 1]])
    expect(read("3. Clarinet 1")).toEqual([["clarinet", 1]])
    expect(read("3. Klarinett")).toEqual([["clarinet", 3]])
    expect(read("3. Trombone")).toEqual([["trombone", 3]])
  })

  it("does not take the number of a list row as the part", () => {
    expect(read("1. Flute", "2. Oboe", "3. Clarinet", "4. Horn")).toEqual([
      ["flute", 1],
      ["oboe", 1],
      ["clarinet", 1],
      ["horn", 1],
    ])
    expect(read("1. Klarinett", "2. Klarinett", "1. Trompet", "2. Trompet")).toEqual([
      ["clarinet", 1],
      ["clarinet", 2],
      ["trumpet", 1],
      ["trumpet", 2],
    ])
  })

  it("keeps a numbered title a title", () => {
    expect(read("4. TRUMPET TUNE")).toEqual([])
    expect(read("4. JINGLE BELLS")).toEqual([])
    // The song's number, with the part on the same line (18 Christmas Songs).
    expect(read("1. O Little Town Of Bethlehem (3rd) Bb Clarinet")).toEqual([["clarinet", 3]])
    expect(read("3. sats fra Trompetkonserten")).toEqual([])
  })

  it("does not take a title in Norwegian, Dutch or German quotation marks as a label", () => {
    for (const line of ["«Silver Bells» 8", "»Silver Bells«", "„Silver Bells“", "„Silver Bells”", "54 «Silver Bells", "Silver Bells»"]) {
      expect(read(line), line).toEqual([])
    }
    expect(read("Tenor Sax «Vignett»")).toEqual([["tenor sax", 1]])
  })

  it("does not take a song title in a Norwegian or Dutch copyright block as a label", () => {
    expect(read("TUBA", "Alle rettigheter forbeholdt", "SILVER BELLS", "Tekst og musikk: Ola Nordmann")).toEqual([["tuba", 1]])
    expect(read("TUBA", "Alle rechten voorbehouden", "SILVER BELLS", "Muziek van Jan Jansen")).toEqual([["tuba", 1]])
    expect(read("Musikk: Ola Nordmann", "FLØYTE", "Tekst: Kari Nordmann")).toEqual([["flute", 1]])
  })
})

describe("flex parts that name their instruments", () => {
  const read = (...lines: string[]) => matchInstruments(lines).entries

  it("reads the running header as the label its first page prints", () => {
    expect(read("3 in C ((1st) Trombone / (1st) Baritone)")).toEqual([
      {
        name: "trombone+baritone",
        key: "C",
        voice: 1,
        raw: "(1st) Trombone / (1st) Baritone",
        label: "(1st) Trombone / (1st) Baritone",
      },
    ])
    expect(read("3 in Bb / (3rd) Bb Clarinet / (3rd) Bb Trumpet")[0]).toMatchObject({
      name: "clarinet+trumpet",
      key: "Bb",
      voice: 3,
      label: "(3rd) Bb Clarinet / (3rd) Bb Trumpet",
    })
    expect(read("l in Bb ((1st) Bb Clarinet / Soprano Saxophone / (1st) Bb Trumpet)")[0]).toMatchObject({
      name: "clarinet+soprano sax+trumpet",
      label: "(1st) Bb Clarinet / Soprano Saxophone / (1st) Bb Trumpet",
    })
    expect(read("1 in C (Flute)")).toEqual([{ name: "flute", key: "C", voice: 1, raw: "Flute" }])
  })

  it("reads the header when OCR lost one side of its bracket", () => {
    expect(read("4 in F (2nd) F Horn)")).toEqual([{ name: "horn", key: "F", voice: 2, raw: "(2nd) F Horn" }])
    expect(read("3 in C ((1st) Trombone / (1st) Baritone")[0].label).toBe("(1st) Trombone / (1st) Baritone")
  })

  it("takes the voice number of the first name only", () => {
    const voices = (line: string) => read(line).map((e) => e.voice)
    expect(voices("3 in Eb ((2nd) Alto Saxophone / (1st) Eb Horn)")).toEqual([2])
    expect(voices("5 in Bb / Bass Clarinet / (3rd) Bb Trombone / (3rd) Bb Baritone / Bb Bass")).toEqual([1])
    expect(voices("1st & 2nd Flute/Piccolo")).toEqual([1, 2])
    expect(voices("Cornet/Trumpet 2")).toEqual([2])
  })

  it("reads the stacked label of the first page as the same shared part", () => {
    expect(read("3 in Eb", "(2nd) Alto Saxophone", "(1st) Eb Horn")).toEqual([
      expect.objectContaining({
        name: "alto sax+horn",
        voice: 2,
        label: "(2nd) Alto Saxophone / (1st) Eb Horn",
      }),
    ])
    expect(read("1 in Bb", "(1st) Bb Clarinet", "Soprano Saxophone", "(1st) Bb Trumpet")[0]).toMatchObject({
      name: "clarinet+soprano sax+trumpet",
      label: "(1st) Bb Clarinet / Soprano Saxophone / (1st) Bb Trumpet",
    })
  })

  it("cuts a song title OCR glued to a label line off the label", () => {
    expect(read("3 in Eb", "(2nd) Alto Saxophone 1. O Little Town Of Bethlehem", "(1st) Eb Horn")[0].label).toBe(
      "(2nd) Alto Saxophone / (1st) Eb Horn",
    )
  })

  it("still joins a bracket with the details of a part to its name", () => {
    expect(read("Percussion I", "(Snare Drum, Bass Drum)")).toHaveLength(1)
    expect(read("Clarinet", "(1st Bb)").map((e) => e.name)).toEqual(["clarinet"])
  })
})

describe("a song title that mentions an instrument", () => {
  const names = (line: string) => matchInstruments([line]).entries.map((e) => e.name)

  it("is no label when 'of the' stands before the name", () => {
    expect(names("Carol Of The Bells")).toEqual([])
    expect(matchInstruments(["Carol Of The Bells"]).matchedIndices.size).toBe(0)
  })

  it("is no label when a song's number and a word stand before the name", () => {
    expect(names("7. Jingle Bells")).toEqual([])
  })

  it("leaves labels alone", () => {
    expect(names("2. Bb Klarinett")).toEqual(["clarinet"])
    expect(names("2. Solo Kornett")).toEqual(["cornet"])
    expect(names("3. Bass Clarinet")).toEqual(["bass clarinet"])
    expect(names("2. Oboe (One or Two players)")).toEqual(["oboe"])
    expect(names("Jingle Bells")).toEqual(["bells"])
  })
})

describe("a credit for one section's music", () => {
  const names = (lines: string[]) => matchInstruments(lines).entries.map((e) => `${e.name} ${e.voice}`)

  it("is no label", () => {
    // Uprising and Crazy train (2026-12-10): printed under the arranger on
    // the first page of every part of a drumline piece.
    expect(names(["Percussion by TONY McCUTCHEN"])).toEqual([])
    expect(names(["Perc. arr. by NICK ANGELIS"])).toEqual([])
    expect(names(["Percussion arranged by Will Rapp"])).toEqual([])
    expect(names(["Slagverk av Ola Nordmann"])).toEqual([])
  })

  it("is read when OCR glues the name to 'by' or reads 'by' as 'bv'", () => {
    expect(names(["Perc. arr. byWILL RAPP"])).toEqual([])
    expect(names(["Percussion bv TONY McCUTCHEN"])).toEqual([])
  })

  it("still counts as a used line, so the title pass leaves it alone", () => {
    expect(matchInstruments(["Percussion by TONY McCUTCHEN"]).matchedIndices.has(0)).toBe(true)
  })

  it("leaves the part's own label as the only name on the page", () => {
    expect(names(["UPRISING", "Snare", "Arranged by TOM WALLACE", "Percussion by TONY McCUTCHEN"])).toEqual([
      "snare drum 1",
    ])
    // Before, the credit's longer alias made this label a cue of it.
    expect(names(["Aux. Perc. 1", "Arranged by TOM WALLACE", "Percussion by TONY McCUTCHEN"])).toEqual([
      "percussion 1",
    ])
  })

  it("leaves labels alone", () => {
    expect(names(["Percussion"])).toEqual(["percussion 1"])
    expect(names(["Percussion 2"])).toEqual(["percussion 2"])
    expect(names(["Baritone B.C."])).toEqual(["baritone 1"])
    expect(names(["Trombone Bb"])).toEqual(["trombone 1"])
    expect(names(["Klarinett avd. 1"])).toEqual(["clarinet 1"])
  })
})

describe("the parts of a marching drumline", () => {
  const read = (line: string) => matchInstruments([line]).entries.map((e) => e.name)

  it("reads the tenor drums by the names publishers print", () => {
    expect(read("QUAD TOMS")).toEqual(["tenor drums"])
    expect(read("Quint Toms")).toEqual(["tenor drums"])
    expect(read("TRI-TOMS")).toEqual(["tenor drums"])
    expect(read("2 - Tri-Toms")).toEqual(["tenor drums"])
  })

  it("does not read an equipment note as the tenor drums", () => {
    expect(read("Toms")).toEqual([])
    expect(read("opt. tenor drum")).toEqual([])
    expect(read("QUAD CITY STOMP")).toEqual([])
  })

  it("reads 'Synth' as a synthesizer, as a whole word only", () => {
    expect(read("Synth")).toEqual(["synthesizer"])
    expect(read("Synthesizer")).toEqual(["synthesizer"])
    expect(read("Synthetic sound")).toEqual([])
  })
})

describe("Chicken Run's labels (2026-12-10)", () => {
  const entry = (line: string) => matchInstruments([line]).entries[0]

  it("keeps a junior part apart from the 1st part of the same instrument", () => {
    expect(entry("Junior Flute")).toMatchObject({ name: "flute", voice: JUNIOR_VOICE })
    expect(entry("3x Junior Bb Clarinet *")).toMatchObject({ name: "clarinet", key: "Bb", voice: JUNIOR_VOICE })
    expect(entry("1st Flute")).toMatchObject({ name: "flute", voice: 1 })
  })

  it("reads C Bass as the tuba in C, and no other bass as one", () => {
    expect(entry("C Bass")).toMatchObject({ name: "tuba", key: "C" })
    expect(entry("C Bass Clarinet").name).toBe("bass clarinet")
    expect(entry("String Bass").name).toBe("string bass")
  })

  it("reads no part from the French cue 'à déf.'", () => {
    expect(matchInstruments(["à déf. Picc."]).entries).toEqual([])
  })
})

describe("short names on a flex edition's labels (2026-12-23)", () => {
  const read = (...lines: string[]) => matchInstruments(lines, lines.map((_, i) => 0.05 + i * 0.015)).entries[0]

  it("reads the short names of single parts", () => {
    expect(read("Bb Bass Clar,")).toMatchObject({ name: "bass clarinet", key: "Bb" })
    expect(read("Altsax").name).toBe("alto sax")
    expect(read("Drumset").name).toBe("drum set")
  })

  it("names every instrument of a shared label that uses short names", () => {
    expect(read("Bb Tenor Sax,", "Trb., Bar 1")).toMatchObject({
      name: "tenor sax+trombone+baritone",
      key: "Bb",
      label: "Bb Tenor Sax / Trombone, Baritone 1",
    })
    expect(read("Bb Bass Clar,", "Bb Trb, Bar, Bass")).toMatchObject({
      name: "bass clarinet+trombone+baritone+tuba",
      key: "Bb",
    })
  })

  it("leaves the same short names alone as cues and staff labels", () => {
    expect(matchInstruments(["C Trb/Bar 1"], [0.6]).entries).toEqual([])
    expect(matchInstruments(["Trb.", "Bar 12"], [0.05, 0.07]).entries).toEqual([])
  })
})
