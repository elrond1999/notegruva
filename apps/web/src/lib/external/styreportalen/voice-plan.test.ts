import { describe, expect, it } from "vitest"
import type { AssignedInstrument } from "@/app/_components/types"
import { nameChanges, proposeMissingVoices } from "./voice-plan"
import type { PortalVoice } from "./voice-plan"
import { planNotefils } from "./notefil-plan"
import { matchVoice, matchVoices } from "./voice-match"

// A slice of the real Store Bergan Skolekorps list (2026-10-20).
const BAND: PortalVoice[] = [
  ["Partitur", "Dirigent"],
  ["Flute 1", "Fløyte"],
  ["Flute 2", "Fløyte"],
  ["Clarinet in Eb", "Klarinett"],
  ["Clarinet 1", "Klarinett"],
  ["Clarinet 2", "Klarinett"],
  ["Clarinet 3", "Klarinett"],
  ["Bass klarinett", "Bass klarinett"],
  ["Alto sax 1", "Saksofon"],
  ["Tenor sax", "Saksofon"],
  ["Horn in F 1", "Horn"],
  ["Horn in F 2", "Horn"],
  ["Tenor trombone 1", "Trombone"],
  ["Tenor trombone 2", "Trombone"],
  ["Tuba 1", "Tuba/Bass"],
  ["Vocal 1", "Ikke instrument"],
].map(([name, gruppe]) => ({ name, gruppe, hidden: false }))

function inst(name: string, key: string, voice: number, group: string): AssignedInstrument {
  return { name, key, voice, group }
}

describe("proposeMissingVoices", () => {
  it("proposes nothing when every voice already matches", () => {
    const voices = [
      inst("clarinet", "Bb", 1, "klarinett"),
      inst("horn", "F", 2, "horn"),
      inst("trombone", "", 1, "trombone"),
      inst("tenor sax", "Bb", 1, "saksofon"),
    ]
    expect(proposeMissingVoices(voices, BAND)).toEqual([])
  })

  it("borrows the band's name for a higher voice number", () => {
    expect(proposeMissingVoices([inst("clarinet", "Bb", 4, "klarinett")], BAND)).toEqual([
      { key: "clarinet Bb 4", name: "Clarinet 4", gruppe: "Klarinett" },
    ])
    expect(proposeMissingVoices([inst("horn", "F", 3, "horn")], BAND)).toEqual([
      { key: "horn F 3", name: "Horn in F 3", gruppe: "Horn" },
    ])
    expect(proposeMissingVoices([inst("trombone", "", 3, "trombone")], BAND)).toEqual([
      { key: "trombone 3", name: "Tenor trombone 3", gruppe: "Trombone" },
    ])
  })

  it("numbers on from an unnumbered band voice", () => {
    expect(proposeMissingVoices([inst("tenor sax", "Bb", 2, "saksofon")], BAND)).toEqual([
      { key: "tenor sax Bb 2", name: "Tenor sax 2", gruppe: "Saksofon" },
    ])
  })

  it("keeps an unusual key in the name, like the band does", () => {
    expect(proposeMissingVoices([inst("clarinet", "Eb", 2, "klarinett")], BAND)).toEqual([])
    expect(proposeMissingVoices([inst("tuba", "Eb", 1, "tuba-bass")], BAND)).toEqual([])
  })

  it("names the solo voice the band's way", () => {
    expect(proposeMissingVoices([inst("clarinet", "Bb", 0, "klarinett")], BAND)).toEqual([
      { key: "clarinet Bb solo", name: "Solo clarinet", gruppe: "Klarinett" },
    ])
  })

  it("names a junior part the band's way", () => {
    expect(proposeMissingVoices([inst("clarinet", "Bb", 99, "klarinett")], BAND)).toEqual([
      { key: "clarinet Bb junior", name: "Junior clarinet", gruppe: "Klarinett" },
    ])
  })

  it("takes the group from the band's sibling voice", () => {
    expect(proposeMissingVoices([inst("vocal", "", 2, "ikke-instrument")], BAND)).toEqual([
      { key: "vocal 2", name: "Vocal 2", gruppe: "Ikke instrument" },
    ])
  })

  it("builds a name from the instrument when the band has none of it", () => {
    expect(proposeMissingVoices([inst("timpani", "", 1, "slagverk")], BAND)).toEqual([
      { key: "timpani 1", name: "Timpani", gruppe: "Slagverk" },
    ])
    expect(
      proposeMissingVoices(
        [inst("cornet", "Bb", 1, "kornett-trompet"), inst("cornet", "Bb", 2, "kornett-trompet")],
        BAND,
      ),
    ).toEqual([
      { key: "cornet Bb 1", name: "Cornet 1", gruppe: "Kornett/Trompet" },
      { key: "cornet Bb 2", name: "Cornet 2", gruppe: "Kornett/Trompet" },
    ])
    expect(proposeMissingVoices([inst("oboe", "C", 1, "obo")], BAND)).toEqual([
      { key: "oboe C 1", name: "Oboe", gruppe: "Obo" },
    ])
    expect(proposeMissingVoices([inst("trumpet", "C", 1, "kornett-trompet")], BAND)).toEqual([
      { key: "trumpet C 1", name: "Trumpet in C", gruppe: "Kornett/Trompet" },
    ])
  })

  it("uses the portal's standard names for a band that has none of them", () => {
    const names = (voices: AssignedInstrument[]) =>
      proposeMissingVoices(voices, []).map((p) => p.name)
    expect(
      names([
        inst("alto clarinet", "Eb", 1, "klarinett"),
        inst("bass clarinet", "Bb", 1, "bass-klarinett"),
        inst("contrabass clarinet", "Bb", 1, "bass-klarinett"),
        inst("english horn", "F", 1, "obo"),
        inst("drum set", "", 1, "slagverk"),
        inst("bells", "", 1, "slagverk"),
        inst("piccolo trumpet", "Bb", 1, "kornett-trompet"),
        inst("trombone", "", 1, "trombone"),
      ]),
    ).toEqual([
      "Alt clarinet",
      "Bass klarinett",
      "Contrabass clarinet",
      "English horn",
      "Drums",
      "Klokkespill",
      "Piccolo trumpet",
      "Tenor trombone",
    ])
    expect(
      names([
        inst("piccolo", "", 1, "floyte"),
        inst("piccolo", "", 2, "floyte"),
        inst("tenor horn", "Eb", 1, "horn"),
        inst("tenor horn", "Eb", 2, "horn"),
        inst("trombone", "", 1, "trombone"),
        inst("trombone", "", 2, "trombone"),
      ]),
    ).toEqual([
      "Piccolo 1",
      "Piccolo 2",
      "Tenor horn in Eb 1",
      "Tenor horn in Eb 2",
      "Tenor trombone 1",
      "Tenor trombone 2",
    ])
  })

  it("creates no near-copy of a band voice", () => {
    const voices = [
      inst("trombone", "Bb", 1, "trombone"),
      inst("trombone", "C", 2, "trombone"),
      inst("tuba", "C", 1, "tuba-bass"),
      inst("horn", "", 1, "horn"),
    ]
    expect(proposeMissingVoices(voices, BAND)).toEqual([])
    expect(proposeMissingVoices([inst("horn", "", 3, "horn")], BAND)).toEqual([
      { key: "horn 3", name: "Horn in F 3", gruppe: "Horn" },
    ])
    expect(proposeMissingVoices([inst("horn", "", 1, "horn")], [])).toEqual([
      { key: "horn 1", name: "Horn in F", gruppe: "Horn" },
    ])
  })

  it("never re-creates a hidden voice", () => {
    const band = [...BAND, { name: "Clarinet 4", gruppe: "Klarinett", hidden: true }]
    expect(proposeMissingVoices([inst("clarinet", "Bb", 4, "klarinett")], band)).toEqual([])
  })

  it("lists each voice once", () => {
    const voices = [inst("clarinet", "Bb", 4, "klarinett"), inst("clarinet", "Bb", 4, "klarinett")]
    expect(proposeMissingVoices(voices, BAND)).toHaveLength(1)
  })

  it("only proposes names the upload step will find again", () => {
    const voices = [
      inst("clarinet", "Bb", 4, "klarinett"),
      inst("horn", "F", 3, "horn"),
      inst("tenor sax", "Bb", 2, "saksofon"),
      inst("clarinet", "Bb", 0, "klarinett"),
      inst("timpani", "", 1, "slagverk"),
      inst("oboe", "C", 1, "obo"),
      inst("drum set", "", 1, "slagverk"),
    ]
    for (const p of proposeMissingVoices(voices, BAND)) {
      expect(matchVoice(p.key, [p.name])).toBe(p.name)
    }
  })

  it("proposes one voice per clef when two voices differ only by clef", () => {
    const bc = { ...inst("euphonium", "", 0, "baryton-euphonium"), clef: "bass" }
    const tc = { ...bc, clef: "treble" }
    const proposals = proposeMissingVoices([bc, tc], [
      ...BAND,
      { name: "Solo euphonium", gruppe: "Baritone/Euphonium", hidden: false },
    ])
    // The band's plain "Solo euphonium" is neither of them.
    expect(proposals).toEqual([
      { key: "euphonium solo BC", name: "Solo euphonium BC", gruppe: "Baritone/Euphonium" },
      { key: "euphonium solo TC", name: "Solo euphonium TC", gruppe: "Baritone/Euphonium" },
    ])
    for (const p of proposals) expect(matchVoice(p.key, [p.name])).toBe(p.name)
  })

  it("finds the band's clef voices and borrows their style", () => {
    const bc = { ...inst("baritone", "", 1, "baryton-euphonium"), clef: "bass" }
    const tc = { ...bc, clef: "treble" }
    const band = [
      ...BAND,
      { name: "Baritone 1 (B.C.)", gruppe: "Baritone/Euphonium", hidden: false },
      { name: "Baritone TC 2", gruppe: "Baritone/Euphonium", hidden: false },
    ]
    expect(proposeMissingVoices([bc, tc], band)).toEqual([
      { key: "baritone 1 TC", name: "Baritone TC 1", gruppe: "Baritone/Euphonium" },
    ])
  })
})

// A part named by its label: one the parser names from the page (`NAMED_PARTS`),
// or one a person typed with "Ny stemme" (lib/custom-voice.ts).
describe("proposeMissingVoices: a part named by its label", () => {
  const blr: AssignedInstrument = {
    name: "bass line reinforcement",
    key: "",
    voice: 1,
    label: "Bass Line Reinforcement",
    group: "tuba-bass",
  }
  const cbl: AssignedInstrument = { name: "convertible bass line", key: "", voice: 1, label: "Convertible Bass Line" }
  const duet: AssignedInstrument = {
    name: "duet for eb instruments",
    key: "",
    voice: 1,
    label: "Duet for Eb instruments",
    group: "saksofon",
  }
  const OTHER = { key: "Annet", name: "Annet", gruppe: "Annet" as const }
  const names = (band: PortalVoice[]) => band.map((v) => v.name)

  it("offers one shared voice for the names the parser took from the page", () => {
    expect(proposeMissingVoices([inst("clarinet", "Bb", 1, "klarinett"), blr, blr, cbl], BAND)).toEqual([OTHER])
  })

  it("offers a name a person typed as a voice of its own, in the section they chose", () => {
    expect(proposeMissingVoices([duet, blr], BAND)).toEqual([
      { key: "Duet for Eb instruments", name: "Duet for Eb instruments", gruppe: "Saksofon" },
      OTHER,
    ])
    const [typed] = proposeMissingVoices([duet], BAND)
    expect(matchVoice(typed.key, [...names(BAND), typed.name])).toBe("Duet for Eb instruments")
    // With no section stored it goes to Annet, never to Ikke instrument.
    const guide = { name: "rhythm guide", key: "", voice: 1, label: "Rhythm Guide" }
    expect(proposeMissingVoices([guide], BAND)).toEqual([
      { key: "Rhythm Guide", name: "Rhythm Guide", gruppe: "Annet" },
    ])
  })

  it("goes under the shared voice once the band has it", () => {
    const after = [...BAND, { ...OTHER, hidden: false }]
    expect(proposeMissingVoices([blr, cbl], after)).toEqual([])
    // A typed name is not filed there: it still asks for its own voice.
    expect(proposeMissingVoices([duet], after).map((p) => p.name)).toEqual(["Duet for Eb instruments"])
    const target = { label: "Bass Line Reinforcement", other: true }
    expect(matchVoices(target, names(after))).toEqual(["Annet"])
    expect(matchVoices(target, names(BAND))).toEqual([])
    // Only a part with no standard name: a plain part that misses stays out.
    expect(matchVoices({ label: "kazoo 1" }, names(after))).toEqual([])
  })

  it("keeps a voice an earlier sync made under the typed name", () => {
    const band = [...BAND, { name: "Bass Line Reinforcement", gruppe: "Tuba/Bass", hidden: false }]
    expect(matchVoices({ label: "Bass Line Reinforcement", other: true }, names(band))).toEqual([
      "Bass Line Reinforcement",
    ])
    // The other named part has no voice of its own there, so the shared one is still offered.
    expect(proposeMissingVoices([blr], band)).toEqual([])
    expect(proposeMissingVoices([blr, cbl], band)).toEqual([OTHER])
  })

  it("does not land in the band's tuba or bass voices", () => {
    const all = [...names(BAND), "Bass", "Bass trombone", "Tuba 2"]
    expect(matchVoice("Bass Line Reinforcement", all)).toBeNull()
  })

  it("marks the part for the shared voice in the upload plan", () => {
    const page = (fileId: string, assignedInstrument: AssignedInstrument) => ({
      fileId,
      pageCategory: "instrument" as const,
      assignedInstrument,
      sortOrder: 1,
      contentHash: fileId,
    })
    const flex = { name: "part 6", key: "Eb", voice: 1, label: "Part 6 in Eb" }
    const plans = planNotefils([
      page("a", blr),
      page("d", duet),
      page("b", flex),
      page("c", inst("clarinet", "Bb", 1, "klarinett")),
    ])
    expect(plans.map((p) => [p.key, p.filename, p.other ?? false])).toEqual([
      ["Bass Line Reinforcement", "Bass Line Reinforcement", true],
      ["Duet for Eb instruments", "Duet for Eb instruments", false],
      ["Part 6 in Eb", "Part 6 in Eb", false],
      ["clarinet Bb 1", "clarinet Bb 1", false],
    ])
  })

  it("shows the director the part's own name beside the shared voice", () => {
    const out = nameChanges(
      { added: ["Bass Line Reinforcement", "clarinet Bb 1"], changed: [], unchanged: 0, held: [], trimmed: {} },
      BAND,
      [OTHER],
      [blr, inst("clarinet", "Bb", 1, "klarinett")],
    )
    expect(out.names?.["Bass Line Reinforcement"]).toBe("Bass Line Reinforcement (Annet)")
    expect(out.added).toEqual(["clarinet Bb 1", "Bass Line Reinforcement"])
  })

  it("names a flex part 'Part N in key', however it was typed", () => {
    const read = { name: "part 6", key: "Eb", voice: 1, label: "Part 6 in Eb" }
    const typed = { name: "1 in bb", key: "", voice: 1, label: "1 in Bb", group: "annet" }
    const proposals = proposeMissingVoices([read, typed], BAND)
    expect(proposals).toEqual([
      { key: "Part 6 in Eb", name: "Part 6 in Eb", gruppe: "Annet" },
      { key: "1 in Bb", name: "Part 1 in Bb", gruppe: "Annet" },
    ])
    for (const p of proposals) expect(matchVoice(p.key, [p.name])).toBe(p.name)
    // The voice an earlier sync made under the typed text is used, not doubled.
    const after = [...BAND, { name: "6 in Eb", gruppe: "Annet", hidden: false }]
    expect(proposeMissingVoices([read], after)).toEqual([])
  })

  it("leaves an unknown name with no stored label on the plain path, number and all", () => {
    const old = { ...blr, name: "glock", label: undefined, group: "slagverk" }
    expect(proposeMissingVoices([old, { ...old, voice: 2 }], BAND).map((p) => p.key)).toEqual(["glock 1", "glock 2"])
  })
})

describe("nameChanges", () => {
  it("names parts by the band's voices, in the band's order", () => {
    const out = nameChanges(
      {
        added: ["clarinet Bb 3", "bass clarinet Bb 1", "clarinet Bb 1", "kazoo 1", "cover"],
        changed: ["tenor sax Bb 1"],
        unchanged: 13,
        held: [],
        trimmed: {},
      },
      BAND,
      [{ key: "kazoo 1", name: "Kazoo", gruppe: "Annet" }],
    )
    expect(out.added).toEqual(["cover", "clarinet Bb 1", "clarinet Bb 3", "bass clarinet Bb 1", "kazoo 1"])
    expect(out.names).toEqual({
      "clarinet Bb 3": "Clarinet 3",
      "bass clarinet Bb 1": "Bass klarinett",
      "clarinet Bb 1": "Clarinet 1",
      "kazoo 1": "Kazoo",
      "tenor sax Bb 1": "Tenor sax",
    })
    expect(out.unchanged).toBe(13)
  })
})
