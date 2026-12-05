import { describe, it, expect } from "vitest"
import {
  computeExpectedWithVariants,
  keepManualVoices,
  manualVoices,
  withoutManualVoice,
  type ExpectedInstrument,
  type ScanInstrument,
} from "./expected-variants"

const overview = (
  name: string,
  key: string,
  voice: number,
  extras?: Partial<ExpectedInstrument>,
): ExpectedInstrument => ({
  name,
  key,
  voice,
  group: "",
  raw: `${name}${voice > 1 ? ` ${voice}` : ""}`,
  source: "overview",
  ...extras,
})

const scan = (
  name: string,
  key: string,
  voice: number,
  extras?: Partial<ScanInstrument>,
): ScanInstrument => ({
  name,
  key,
  voice,
  group: "",
  ...extras,
})

describe("computeExpectedWithVariants", () => {
  it("keeps overview entries even when no scans match", () => {
    const result = computeExpectedWithVariants(
      [overview("oboe", "", 1)],
      [],
    )
    expect(result).toEqual([
      expect.objectContaining({ name: "oboe", key: "", voice: 1, source: "overview" }),
    ])
  })

  it("does not duplicate an overview entry that matches a scan exactly", () => {
    const result = computeExpectedWithVariants(
      [overview("clarinet", "Bb", 1)],
      [scan("clarinet", "Bb", 1)],
    )
    expect(result).toHaveLength(1)
    expect(result[0].source).toBe("overview")
  })

  it("adds a same-name+voice scan with a different key as overview-variant", () => {
    const result = computeExpectedWithVariants(
      [overview("tuba", "", 1)],
      [scan("tuba", "Bb", 1)],
    )
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({ key: "", source: "overview" })
    expect(result[1]).toMatchObject({ key: "Bb", source: "overview-variant" })
  })

  it("adds a same-name+voice scan with a different clef as overview-variant", () => {
    const result = computeExpectedWithVariants(
      [overview("baritone", "", 1, { clef: "treble" })],
      [scan("baritone", "", 1, { clef: "bass" })],
    )
    expect(result).toHaveLength(2)
    expect(result[1]).toMatchObject({ clef: "bass", source: "overview-variant" })
  })

  it("does not spawn a variant for a c-clef scan when a same-name+voice baseline row exists", () => {
    // C clef is a template-detector misread in band repertoire (A Christmas
    // Suite: the Baritone B.C. front page detected as "c"). A variant row
    // would exact-match the page in the UI and steal it from the real
    // T.C./B.C. slot, so the misread scan must fold into the baseline.
    const result = computeExpectedWithVariants(
      [
        overview("baritone", "", 1, { clef: "treble" }),
        overview("baritone", "", 1, { clef: "bass" }),
      ],
      [scan("baritone", "", 1, { clef: "c" })],
    )
    expect(result).toHaveLength(2)
    expect(result.every((e) => e.source === "overview")).toBe(true)
  })

  it("still adds a c-clef scan as scan-only when no baseline row shares its name+voice", () => {
    const result = computeExpectedWithVariants(
      [overview("oboe", "", 1)],
      [scan("baritone", "", 1, { clef: "c" })],
    )
    expect(result).toHaveLength(2)
    expect(result[1]).toMatchObject({ name: "baritone", clef: "c", source: "scan-only" })
  })

  it("tags a scan whose name is not on the overview as scan-only", () => {
    const result = computeExpectedWithVariants(
      [overview("trumpet", "Bb", 1)],
      [scan("flute", "", 1)],
    )
    expect(result).toHaveLength(2)
    expect(result[1]).toMatchObject({ name: "flute", source: "scan-only" })
  })

  it("dedupes repeated scans of the same slot", () => {
    const result = computeExpectedWithVariants(
      [overview("tuba", "", 1)],
      [scan("tuba", "Bb", 1), scan("tuba", "Bb", 1)],
    )
    // Two Bb tuba scans collapse to a single Bb variant slot.
    expect(result).toHaveLength(2)
    expect(result.filter((e) => e.key === "Bb")).toHaveLength(1)
  })

  it("treats legacy entries (no source field) as overview", () => {
    const legacy = {
      name: "oboe",
      key: "",
      voice: 1,
      group: "",
      raw: "Oboe",
    } as ExpectedInstrument
    const result = computeExpectedWithVariants(
      [legacy],
      [scan("oboe", "Bb", 1)],
    )
    expect(result[0].source).toBe("overview")
    expect(result[1]).toMatchObject({ key: "Bb", source: "overview-variant" })
  })

  it("rebuilds variants and scan-only from scratch (idempotent)", () => {
    // Existing list contains a stale variant for a scan that no longer
    // exists — re-running should drop it.
    const stale: ExpectedInstrument = {
      name: "tuba",
      key: "C",
      voice: 1,
      group: "",
      raw: "",
      source: "overview-variant",
    }
    const result = computeExpectedWithVariants(
      [overview("tuba", "", 1), stale],
      [scan("tuba", "Bb", 1)],
    )
    expect(result.map((e) => ({ key: e.key, source: e.source }))).toEqual([
      { key: "", source: "overview" },
      { key: "Bb", source: "overview-variant" },
    ])
  })

  it("rebuilds scan-only entries on top of an empty overview", () => {
    // Overview-less fallback: prior pass tagged everything scan-only.
    // Re-running should still produce scan-only entries reflecting the
    // current scan list.
    const prior: ExpectedInstrument[] = [
      { name: "stale", key: "", voice: 1, group: "", raw: "", source: "scan-only" },
    ]
    const result = computeExpectedWithVariants(prior, [scan("flute", "", 1)])
    expect(result).toEqual([
      expect.objectContaining({ name: "flute", source: "scan-only" }),
    ])
  })

  describe("note set 6nP3DPQYSH1Gp49hNiL4Q (real-world tuba case)", () => {
    // Overview declares Tuba (no key). Scans contain three tuba pages:
    // one Eb and two Bb. Expected outcome: overview slot stays empty
    // (covered downstream by sibling variants), two variant slots are
    // added — one per distinct key.
    it("produces overview + Eb variant + Bb variant for the tuba family", () => {
      const result = computeExpectedWithVariants(
        [overview("tuba", "", 1)],
        [
          scan("tuba", "Eb", 1),
          scan("tuba", "Bb", 1),
          scan("tuba", "Bb", 1),
        ],
      )
      expect(result).toHaveLength(3)
      const byKey = new Map(result.map((e) => [e.key, e.source]))
      expect(byKey.get("")).toBe("overview")
      expect(byKey.get("Eb")).toBe("overview-variant")
      expect(byKey.get("Bb")).toBe("overview-variant")
    })

    it("emits Horn F (overview) and Horn Eb (variant) for the same voice", () => {
      const result = computeExpectedWithVariants(
        [overview("horn", "F", 1)],
        [scan("horn", "F", 1), scan("horn", "Eb", 1)],
      )
      expect(result).toHaveLength(2)
      const byKey = new Map(result.map((e) => [e.key, e.source]))
      expect(byKey.get("F")).toBe("overview")
      expect(byKey.get("Eb")).toBe("overview-variant")
    })
  })
})

// Voices a person made with "Ny stemme" (lib/custom-voice.ts).
describe("manual voices", () => {
  const manual = (name: string, extras?: Partial<ExpectedInstrument>): ExpectedInstrument => ({
    name,
    key: "",
    voice: 1,
    group: "tuba-bass",
    raw: "",
    label: "Bass Line Reinforcement",
    source: "manual",
    ...extras,
  })
  const BLR = manual("bass line reinforcement")

  it("keeps a manual voice with no pages next to the overview", () => {
    const result = computeExpectedWithVariants([overview("tuba", "", 1), BLR], [scan("tuba", "", 1)])
    expect(result).toEqual([expect.objectContaining({ name: "tuba", source: "overview" }), BLR])
  })

  it("gives a scan of a manual voice no row of its own", () => {
    const result = computeExpectedWithVariants(
      [overview("tuba", "", 1), BLR],
      [scan("bass line reinforcement", "", 1, { group: "tuba-bass", label: "Bass Line Reinforcement" })],
    )
    expect(result.filter((e) => e.name === "bass line reinforcement")).toEqual([BLR])
  })

  it("keeps a manual voice in a set with no overview, and does not count it as one", () => {
    const prior = [{ ...overview("flute", "", 1), source: "scan-only" as const }, BLR]
    const result = computeExpectedWithVariants(prior, [scan("flute", "", 1)])
    expect(result).toEqual([expect.objectContaining({ name: "flute", source: "scan-only" }), BLR])
  })

  it("is the same list when run twice", () => {
    const once = computeExpectedWithVariants([overview("tuba", "", 1), BLR], [scan("tuba", "Bb", 1)])
    expect(computeExpectedWithVariants(once, [scan("tuba", "Bb", 1)])).toEqual(once)
  })

  it("carries manual voices over to a freshly analyzed list", () => {
    const fresh = [overview("tuba", "", 1), overview("flute", "", 1)]
    expect(keepManualVoices(fresh, [overview("oboe", "", 1), BLR])).toEqual([...fresh, BLR])
    expect(keepManualVoices([], [BLR])).toEqual([BLR])
    expect(keepManualVoices(fresh, null)).toEqual(fresh)
  })

  it("does not add a manual voice the new list already holds", () => {
    const fresh = [overview("bass line reinforcement", "", 1)]
    expect(keepManualVoices(fresh, [BLR])).toEqual(fresh)
    expect(manualVoices([BLR, BLR])).toEqual([BLR])
  })

  it("removes only the manual entry of the voice", () => {
    const list = [overview("tuba", "", 1), BLR, manual("flex part 1")]
    expect(withoutManualVoice(list, { name: "bass line reinforcement" })).toEqual([list[0], list[2]])
    // An overview voice is not a hand-made one: nothing to remove.
    expect(withoutManualVoice(list, { name: "tuba", key: "", voice: 1 })).toEqual(list)
  })
})
