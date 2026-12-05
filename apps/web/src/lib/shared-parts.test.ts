/**
 * A shared part (one sheet whose label names several instruments) is its own
 * voice everywhere a voice is keyed: the voice slot, the expected list, the
 * rename ids and the headings. See docs/spec.md, *Shared parts*.
 */
import { describe, it, expect } from "vitest"
import { computeExpectedWithVariants, type ExpectedInstrument, type ScanInstrument } from "./expected-variants"
import { reconcileKeysWithinVoice } from "./key-consensus"
import { groupRescanPages } from "./rescan-list"
import { formatVoiceHeading, sharedVoiceHeading } from "./voice-heading"
import { customVoiceName, parseVoiceNameId, voiceNameId } from "./voice-names"
import { voiceSlot } from "./voice-slot"

const SHARED = "trombone+baritone+bassoon"
const SHARED_LABEL = "Trombones / Baritone BC / Bassoon"

const listed = (name: string, extras: Partial<ExpectedInstrument> = {}): ExpectedInstrument => ({
  name,
  key: "",
  voice: 1,
  group: "",
  raw: name,
  source: "overview",
  ...extras,
})

const scan = (name: string, extras: Partial<ScanInstrument> = {}): ScanInstrument => ({
  name,
  key: "",
  voice: 1,
  group: "",
  ...extras,
})

describe("a shared part is its own voice", () => {
  it("has another voice slot than a plain part of any of its instruments", () => {
    const shared = voiceSlot({ name: SHARED, key: "", voice: 1 })
    for (const name of ["trombone", "baritone", "bassoon"]) {
      expect(voiceSlot({ name, key: "", voice: 1 })).not.toBe(shared)
    }
    // Two scans of the shared sheet share a slot, so voice dedupe compares them.
    expect(voiceSlot({ name: SHARED, key: "", voice: 1 })).toBe(shared)
    expect(voiceSlot({ name: "cornet+trumpet", key: "Bb", voice: 1 })).not.toBe(
      voiceSlot({ name: "cornet+trumpet", key: "Bb", voice: 2 }),
    )
  })

  it("has its own rename id, which reads back whole", () => {
    const id = voiceNameId({ name: SHARED, key: "", voice: 1 })
    expect(id).not.toBe(voiceNameId({ name: "trombone", key: "", voice: 1 }))
    expect(parseVoiceNameId(id)).toEqual({ name: SHARED, key: "", voice: 1 })
    const names = { [id]: "Trombone og fagott" }
    expect(customVoiceName(names, { name: SHARED, key: "", voice: 1 })).toBe("Trombone og fagott")
    expect(customVoiceName(names, { name: "trombone", key: "", voice: 1 })).toBeNull()
  })

  it("does not take or give a key in key consensus with a plain part", () => {
    const fixes = reconcileKeysWithinVoice([
      { fileId: "plain", name: "cornet", key: "Bb", voice: 1, isManual: false },
      { fileId: "shared", name: "cornet+trumpet", key: "", voice: 1, isManual: false },
    ])
    expect(fixes).toEqual([])
  })

  it("is listed apart from the plain part on the rescan list, under its label", () => {
    const at = new Date("2026-11-11T10:00:00Z")
    const base = {
      noteSetId: "set",
      noteSetTitle: "A Snowy Christmas Day",
      pageCategory: "instrument" as const,
      updatedAt: null,
      rescanRequestedAt: at,
      rescanRequestedBy: null,
    }
    const [set] = groupRescanPages([
      { ...base, id: "a", sortOrder: 1, assignedInstrument: { name: SHARED, key: "", voice: 1, label: SHARED_LABEL } },
      { ...base, id: "b", sortOrder: 2, assignedInstrument: { name: "trombone", key: "", voice: 1 } },
    ])
    expect(set.voices.map((v) => v.label)).toEqual([SHARED_LABEL, "trombone"])
  })
})

describe("the heading of a shared part", () => {
  it("is its printed label", () => {
    expect(sharedVoiceHeading({ name: SHARED, key: "", voice: 1, label: SHARED_LABEL })).toBe(SHARED_LABEL)
    expect(sharedVoiceHeading({ name: "cornet+trumpet", key: "Bb", voice: 2, label: "2nd Bb Cornet/Trumpet" })).toBe(
      "2nd Bb Cornet/Trumpet",
    )
  })

  it("names every instrument when no label is stored", () => {
    expect(sharedVoiceHeading({ name: "oboe+bells", key: "", voice: 1 })).toBe("oboe / bells")
    expect(formatVoiceHeading("cornet+trumpet", "Bb", 2)).toBe("cornet / trumpet 2 (Bb)")
  })

  it("leaves a plain part as it was", () => {
    expect(sharedVoiceHeading({ name: "trumpet", key: "Bb", voice: 2 })).toBe("trumpet 2 (Bb)")
  })
})

describe("computeExpectedWithVariants with shared parts", () => {
  it("adds a scanned shared part as its own voice, with its label", () => {
    const result = computeExpectedWithVariants(
      [listed("trombone"), listed("baritone"), listed("bassoon")],
      [scan(SHARED, { label: SHARED_LABEL, group: "trombone" }), scan("trombone")],
    )
    expect(result.map((e) => `${e.name}:${e.source}`)).toEqual([
      "trombone:overview",
      "baritone:overview",
      "bassoon:overview",
      `${SHARED}:scan-only`,
    ])
    expect(result[3]).toMatchObject({ label: SHARED_LABEL, group: "trombone" })
  })

  it("gives a plain scan no row of its own when the list names its sheet as shared", () => {
    // The list says "C Flute-Piccolo"; the pages say "Flute".
    const flutePiccolo = listed("flute+piccolo", { key: "C", label: "C Flute-Piccolo" })
    const result = computeExpectedWithVariants([flutePiccolo, listed("oboe")], [scan("flute", { key: "C" }), scan("piccolo")])
    expect(result.map((e) => e.name)).toEqual(["flute+piccolo", "oboe"])
  })

  it("keeps a plain scan's row when the list has that instrument too, or the number differs", () => {
    const flutePiccolo = listed("flute+piccolo", { key: "C", label: "C Flute-Piccolo" })
    const withFlute = computeExpectedWithVariants([flutePiccolo, listed("flute")], [scan("flute", { key: "C" })])
    expect(withFlute.map((e) => `${e.name}:${e.source}`)).toEqual([
      "flute+piccolo:overview",
      "flute:overview",
      "flute:overview-variant",
    ])
    const second = computeExpectedWithVariants([flutePiccolo], [scan("flute", { voice: 2 })])
    expect(second.map((e) => `${e.name}:${e.voice}:${e.source}`)).toEqual([
      "flute+piccolo:1:overview",
      "flute:2:scan-only",
    ])
  })

  it("keeps the label when the set has no list", () => {
    const result = computeExpectedWithVariants([], [scan("oboe+bells", { label: "Oboe-Bells", group: "obo" })])
    expect(result).toEqual([
      { name: "oboe+bells", key: "", voice: 1, group: "obo", raw: "", label: "Oboe-Bells", source: "scan-only" },
    ])
  })
})
