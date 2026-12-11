import { describe, expect, it } from "vitest"
import type { AssignedInstrument } from "@/app/_components/types"
import type { ExternalPart } from "../types"
import { diffNotefils, isSiblingFile, planNotefils, type PlanFile } from "./notefil-plan"
import { flexPartName, matchVoice } from "./voice-match"
import { nameChanges, proposeMissingVoices, type PortalVoice } from "./voice-plan"

const sheet = (name: string, key: string, part: string, group = "horn", voice = 1): AssignedInstrument => ({
  name,
  key,
  voice,
  group,
  part,
})
const page = (assignedInstrument: AssignedInstrument, i: number): PlanFile => ({
  fileId: `f${i}`,
  pageCategory: "instrument",
  assignedInstrument,
  sortOrder: i,
  contentHash: `h${i}`,
})
const list = (...names: string[]): PortalVoice[] => names.map((name) => ({ name, gruppe: "Annet", hidden: false }))

const HORN = sheet("horn", "F", "4")
const TUBA = sheet("tuba", "Bb", "7", "tuba-bass")
const BASS_CLARINET = sheet("bass clarinet", "Bb", "7", "bass-klarinett")
const SHARED = sheet("trombone+baritone", "C", "3", "trombone")

describe("the sheets of a flex set in Styreportalen", () => {
  it("go under their part and key, with the instrument in the file name", () => {
    const plans = planNotefils([HORN, TUBA, BASS_CLARINET, SHARED, sheet("flute", "C", "solo 1"), sheet("trumpet", "", "super")].map(page))
    expect(plans.map((p) => [p.stemme, p.filename])).toEqual([
      ["Part 4 in F", "Part 4 in F (Horn)"],
      ["Part 7 in Bb", "Part 7 in Bb (Tuba)"],
      ["Part 7 in Bb", "Part 7 in Bb (Bass clarinet)"],
      ["Part 3 in C", "Part 3 in C (Trombone, baritone)"],
      ["Soloist 1 in C", "Soloist 1 in C (Flute)"],
      ["Super Part", "Super Part (Trumpet)"],
    ])
    // Never also under the instruments of a shared sheet.
    expect(plans.map((p) => p.members)).toEqual(plans.map(() => undefined))
  })

  it("keep apart two horns of one part, and one clef from another", () => {
    const tc = { ...sheet("baritone", "Bb", "6"), clef: "treble" }
    const plans = planNotefils([HORN, sheet("horn", "F", "4", "horn", 2), tc, { ...tc, clef: "bass" }].map(page))
    expect(plans.map((p) => p.filename)).toEqual([
      "Part 4 in F (Horn)",
      "Part 4 in F (Horn 2)",
      "Part 6 in Bb (Baritone TC)",
      "Part 6 in Bb (Baritone BC)",
    ])
  })

  it("leave a part that names no instrument, and a voice with no part, as they were", () => {
    const named = { name: "part 6", key: "Eb", voice: 1, label: "Part 6 in Eb", part: "6", group: "annet" }
    const typed = { name: "1 in bb", key: "", voice: 1, label: "1 in Bb", part: "1", group: "annet" }
    const drums = { name: "drum set", key: "", voice: 1, group: "slagverk" }
    const plans = planNotefils([named, typed, drums].map(page))
    expect(plans.map((p) => [p.key, p.stemme])).toEqual([
      ["Part 6 in Eb", "Part 6 in Eb"],
      ["1 in Bb", "1 in Bb"],
      ["drum set 1", "drum set 1"],
    ])
  })

  it("stay apart when they name no instrument and differ by key only", () => {
    const part2 = (key: string) => ({ name: "part 2", key, voice: 1, label: `Part 2 in ${key}`, part: "2", group: "ikke-instrument" })
    const keys = ["Eb", "Bb", "C"].map(part2)
    expect(planNotefils(keys.map(page)).map((p) => p.filename)).toEqual(["Part 2 in Eb", "Part 2 in Bb", "Part 2 in C"])
    expect(proposeMissingVoices(keys, []).map((v) => v.name)).toEqual(["Part 2 in Eb", "Part 2 in Bb", "Part 2 in C"])
  })

  it("get one new voice for each part and key the band lacks", () => {
    const missing = proposeMissingVoices([HORN, TUBA, BASS_CLARINET, SHARED], list("4 in F", "Horn in F 1", "Tuba 1"))
    expect(missing.map((v) => v.name)).toEqual(["Part 7 in Bb", "Part 3 in C"])
    expect(new Set(missing.map((v) => v.gruppe)).size).toBe(1)
  })

  it("read by their own file name in the summary before a sync", () => {
    const instruments = [TUBA, BASS_CLARINET]
    const added = planNotefils(instruments.map(page)).map((p) => p.key)
    const changes = { added, changed: [], unchanged: 0, held: [], trimmed: {} }
    expect(nameChanges(changes, list("Part 7 in Bb"), [], instruments).names).toEqual({
      "Part 7 in Bb (Tuba)": "Part 7 in Bb (Tuba)",
      "Part 7 in Bb (Bass clarinet)": "Part 7 in Bb (Bass clarinet)",
    })
  })

  it("are both found again on the next sync, and neither is taken for the band's own file", () => {
    const plans = planNotefils([TUBA, BASS_CLARINET].map(page))
    const uploaded = (i: number): ExternalPart => ({
      key: plans[i].key,
      label: "Part 7 in Bb",
      filename: plans[i].filename,
      notefilId: `n${i}`,
      fingerprint: plans[i].fingerprint,
      uploadedAt: "2026-12-11T10:00:00Z",
    })
    expect(diffNotefils(plans, [uploaded(0), uploaded(1)]).map((p) => p.change)).toEqual(["unchanged", "unchanged"])

    // A sync that stopped after the tuba: its file is ours, so the bass
    // clarinet still goes up.
    expect(isSiblingFile(plans[1], "Part 7 in Bb", [uploaded(0)])).toBe(true)
    // The band's own file under the voice is kept, as for any part.
    expect(isSiblingFile(plans[1], "Part 7 in Bb", [])).toBe(false)
    expect(isSiblingFile(plans[1], "Part 7 in Bb", [{ ...uploaded(0), kept: true }])).toBe(false)
  })
})

describe("flexPartName", () => {
  it("knows the extra parts", () => {
    expect(flexPartName("super part in eb")).toBe("Super Part in Eb")
    expect(flexPartName("Soloist 1 in C")).toBe("Soloist 1 in C")
    expect(flexPartName("Soloist")).toBeNull()
    expect(matchVoice("Super Part in F", ["Super part in Bb", "Super part in F"])).toBe("Super part in F")
  })
})
