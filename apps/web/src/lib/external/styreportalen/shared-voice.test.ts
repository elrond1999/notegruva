/**
 * A shared part (one sheet whose label names several instruments) goes to
 * Styreportalen as one file, under the voice of each instrument it names.
 * The ones the band lacks are offered as plain voices, never one voice named
 * by the printed label. See
 * docs/specs/third-party-ingest-styreportalen.md, *Shared parts*.
 */
import { describe, expect, it } from "vitest"
import type { AssignedInstrument } from "@/app/_components/types"
import { planNotefils } from "./notefil-plan"
import type { PlanFile } from "./notefil-plan"
import { formatVoiceLabel, sharedMemberLabels, voiceLabeler } from "./voice-label"
import { matchVoice, matchVoices } from "./voice-match"
import { nameChanges, proposeMissingVoices } from "./voice-plan"
import type { PortalVoice } from "./voice-plan"

const SHARED: AssignedInstrument = {
  name: "trombone+baritone+bassoon",
  key: "",
  voice: 1,
  group: "trombone",
  label: "Trombones / Baritone BC / Bassoon",
}
const CORNET_1: AssignedInstrument = {
  name: "cornet+trumpet",
  key: "Bb",
  voice: 1,
  group: "kornett-trompet",
  label: "1st Bb Cornet/Trumpet",
}
const TROMBONE_1: AssignedInstrument = { name: "trombone", key: "", voice: 1, group: "trombone" }

const BAND: PortalVoice[] = [
  ["Trumpet 1", "Kornett/Trompet"],
  ["Tenor trombone 1", "Trombone"],
  ["Bassoon", "Fagott"],
].map(([name, gruppe]) => ({ name, gruppe, hidden: false }))

const page = (fileId: string, sortOrder: number, assignedInstrument: AssignedInstrument): PlanFile => ({
  fileId,
  pageCategory: "instrument",
  assignedInstrument,
  sortOrder,
  contentHash: `hash-${fileId}`,
})

describe("formatVoiceLabel for a shared part", () => {
  it("is the printed label, slash kept", () => {
    expect(formatVoiceLabel(SHARED)).toBe("Trombones / Baritone BC / Bassoon")
    expect(formatVoiceLabel(CORNET_1)).toBe("1st Bb Cornet/Trumpet")
  })

  it("is built from the instrument names when no label is stored", () => {
    expect(formatVoiceLabel({ name: "oboe+bells", key: "", voice: 1 })).toBe("oboe / bells")
    expect(formatVoiceLabel({ name: "cornet+trumpet", key: "Bb", voice: 2 })).toBe("cornet / trumpet Bb 2")
  })

  it("leaves a plain voice as it was", () => {
    expect(formatVoiceLabel(TROMBONE_1)).toBe("trombone 1")
  })
})

describe("voiceLabeler with shared parts", () => {
  it("gives every page of a shared part the label of its first page", () => {
    // OCR read the label a little differently on page 2.
    const second = { ...SHARED, label: "Trombones / Baritone BC / Bassoon - 2", pageIndex: 2 }
    const labelOf = voiceLabeler([SHARED, second, TROMBONE_1])
    expect(labelOf(second)).toBe("Trombones / Baritone BC / Bassoon")
    expect(labelOf(SHARED)).toBe("Trombones / Baritone BC / Bassoon")
    expect(labelOf(TROMBONE_1)).toBe("trombone 1")
  })
})

describe("planNotefils with a shared part", () => {
  it("makes one file for the shared part, apart from the plain trombone", () => {
    const plans = planNotefils([
      page("s1", 1, SHARED),
      page("s2", 2, { ...SHARED, pageIndex: 2 }),
      page("t1", 3, TROMBONE_1),
    ])
    expect(plans.map((p) => [p.key, p.files.map((f) => f.fileId)])).toEqual([
      ["Trombones / Baritone BC / Bassoon", ["s1", "s2"]],
      ["trombone 1", ["t1"]],
    ])
    // The file name cannot hold a slash; the voice name keeps it.
    expect(plans[0]).toMatchObject({
      filename: "Trombones Baritone BC Bassoon",
      stemme: "Trombones / Baritone BC / Bassoon",
      members: ["trombone 1", "baritone 1", "bassoon 1"],
      gruppe: "Trombone",
    })
    expect(plans[1].members).toBeUndefined()
  })
})

describe("proposeMissingVoices with shared parts", () => {
  it("proposes the plain voices the band lacks, never one named by the label", () => {
    const proposals = proposeMissingVoices([SHARED, CORNET_1, TROMBONE_1], BAND)
    expect(proposals).toEqual([
      { key: "baritone 1", name: "Baritone", gruppe: "Baritone/Euphonium" },
      { key: "cornet Bb 1", name: "Cornet", gruppe: "Kornett/Trompet" },
    ])
    // Once created, the upload finds every voice of both parts.
    const names = [...BAND.map((v) => v.name), ...proposals.map((p) => p.name)]
    expect(matchVoices(target(SHARED), names)).toEqual(["Tenor trombone 1", "Baritone", "Bassoon"])
    expect(matchVoices(target(CORNET_1), names)).toEqual(["Cornet", "Trumpet 1"])
  })

  it("numbers a voice by the other shared parts of the set", () => {
    const second = { ...CORNET_1, voice: 2, label: "2nd Bb Cornet/Trumpet" }
    expect(proposeMissingVoices([CORNET_1, second], BAND).map((p) => p.name)).toEqual([
      "Cornet 1",
      "Cornet 2",
      "Trumpet 2",
    ])
  })

  it("offers a voice once when a plain part and a shared part both need it", () => {
    const cornet: AssignedInstrument = { name: "cornet", key: "Bb", voice: 1, group: "kornett-trompet" }
    expect(proposeMissingVoices([cornet, CORNET_1], BAND).map((p) => p.key)).toEqual(["cornet Bb 1"])
    expect(proposeMissingVoices([CORNET_1, cornet], BAND).map((p) => p.key)).toEqual(["cornet Bb 1"])
  })

  it("leaves the part's key out of a voice that has none", () => {
    const mallets: AssignedInstrument = { name: "clarinet+bells", key: "C", voice: 1, label: "C Clarinet/Mallets" }
    const proposals = proposeMissingVoices([mallets], BAND)
    expect(proposals.map((p) => [p.key, p.name, p.gruppe])).toEqual([
      ["clarinet C 1", "Clarinet in C", "Klarinett"],
      ["bells C 1", "Klokkespill", "Slagverk"],
    ])
    expect(matchVoices(target(mallets), proposals.map((p) => p.name))).toEqual(["Clarinet in C", "Klokkespill"])
  })

  it("never files a shared part under a plain voice of one of its instruments", () => {
    const names = BAND.map((v) => v.name)
    expect(matchVoice(formatVoiceLabel(SHARED), names)).toBeNull()
    expect(matchVoice(formatVoiceLabel(CORNET_1), names)).toBeNull()
  })

  it("proposes nothing when the band has a voice named by the label", () => {
    const band = [...BAND, { name: "Trombones / Baritone BC / Bassoon", gruppe: "Trombone", hidden: false }]
    expect(proposeMissingVoices([SHARED], band)).toEqual([])
  })

  it("proposes a shared part's voices once, however many pages it has", () => {
    const proposals = proposeMissingVoices([SHARED, { ...SHARED, pageIndex: 2 }], BAND)
    expect(proposals.map((p) => p.name)).toEqual(["Baritone"])
  })
})

// The band has a voice for every instrument the labels name.
const FULL_BAND: PortalVoice[] = [
  ...BAND,
  { name: "Cornet 1", gruppe: "Kornett/Trompet", hidden: false },
  { name: "Baritone", gruppe: "Baritone/Euphonium", hidden: false },
]
const target = (a: AssignedInstrument) => ({
  label: formatVoiceLabel(a),
  members: sharedMemberLabels(a),
})

describe("a shared part whose instruments all have a voice", () => {
  const names = FULL_BAND.map((v) => v.name)

  it("names each instrument with the part's key and number", () => {
    expect(sharedMemberLabels(CORNET_1)).toEqual(["cornet Bb 1", "trumpet Bb 1"])
    expect(sharedMemberLabels({ ...CORNET_1, voice: 2 })).toEqual(["cornet Bb 2", "trumpet Bb 2"])
    expect(sharedMemberLabels(TROMBONE_1)).toBeUndefined()
  })

  it("goes under every one of those voices, in label order", () => {
    expect(matchVoices(target(CORNET_1), names)).toEqual(["Cornet 1", "Trumpet 1"])
    expect(matchVoices(target(SHARED), names)).toEqual(["Tenor trombone 1", "Baritone", "Bassoon"])
  })

  it("is not offered as a new voice", () => {
    expect(proposeMissingVoices([SHARED, CORNET_1, TROMBONE_1], FULL_BAND)).toEqual([])
  })

  it("has no place when one instrument has no voice", () => {
    // BAND has "Trumpet 1" but no "Cornet 1": never under the trumpet alone.
    expect(matchVoices(target(CORNET_1), BAND.map((v) => v.name))).toEqual([])
    // The second cornet/trumpet has neither voice.
    const second = { ...CORNET_1, voice: 2, label: "2nd Bb Cornet/Trumpet" }
    expect(proposeMissingVoices([second], FULL_BAND)).toEqual([
      { key: "cornet Bb 2", name: "Cornet 2", gruppe: "Kornett/Trompet" },
      { key: "trumpet Bb 2", name: "Trumpet 2", gruppe: "Kornett/Trompet" },
    ])
  })

  it("keeps a voice named by the label when the band has one", () => {
    // Made by an earlier sync: the part's files are there already.
    const withOwn = [...names, "1st Bb Cornet/Trumpet"]
    expect(matchVoices(target(CORNET_1), withOwn)).toEqual(["1st Bb Cornet/Trumpet"])
  })

  it("leaves a plain part on its one voice", () => {
    expect(matchVoices(target(TROMBONE_1), names)).toEqual(["Tenor trombone 1"])
    expect(matchVoices({ label: "kazoo 1" }, names)).toEqual([])
  })

  it("shows the director every voice the file goes under", () => {
    const out = nameChanges(
      { added: ["1st Bb Cornet/Trumpet", "trombone 1"], changed: [], unchanged: 0, held: [], trimmed: {} },
      FULL_BAND,
      [],
      [CORNET_1, TROMBONE_1],
    )
    expect(out.names).toEqual({
      "1st Bb Cornet/Trumpet": "Cornet 1 + Trumpet 1",
      "trombone 1": "Tenor trombone 1",
    })
    // Ordered by the first voice it goes under: Tenor trombone 1 is earlier in the list.
    expect(out.added).toEqual(["trombone 1", "1st Bb Cornet/Trumpet"])
  })

  it("shows the name a voice still to be created will get", () => {
    const missing = proposeMissingVoices([CORNET_1], BAND)
    const out = nameChanges(
      { added: ["1st Bb Cornet/Trumpet"], changed: [], unchanged: 0, held: [], trimmed: {} },
      BAND,
      missing,
      [CORNET_1],
    )
    expect(out.names).toEqual({ "1st Bb Cornet/Trumpet": "Cornet + Trumpet 1" })
  })
})
