import { describe, expect, it } from "vitest"
import { missingPageParts, missingPartNumbers, moveMergedIds, moveVoiceIds, voiceIdsWithPart } from "./flex-parts.js"
import { computeExpectedWithVariants } from "./expected-variants.js"
import { groupRescanPages } from "./rescan-list.js"
import { headingWithoutPart, sharedVoiceHeading } from "./voice-heading.js"
import { parseVoiceNameId, voiceNameId } from "./voice-names.js"
import { voiceSlot } from "./voice-slot.js"
import { resolveNewVoice } from "./custom-voice.js"
import { noteSetStatusDetail, overviewVoiceCounts, parseVoiceSummary } from "./note-set-status.js"

const horn = (part?: string) => ({ name: "horn", key: "F", voice: 1, ...(part ? { part } : {}) })

describe("missingPageParts", () => {
  it("gives a later page the only part its voice has", () => {
    const found = missingPageParts([
      { fileId: "a", voice: horn("3") },
      { fileId: "a2", voice: horn() },
      { fileId: "t", voice: { name: "tuba", key: "Eb" } },
    ])
    expect([...found]).toEqual([["a2", "3"]])
  })

  it("does not guess between two parts", () => {
    expect(
      missingPageParts([
        { fileId: "a", voice: horn("3") },
        { fileId: "b", voice: horn("4") },
        { fileId: "later", voice: horn() },
      ]).size,
    ).toBe(0)
  })

  it("reads the part off a page a person placed, unless they put it on another instrument", () => {
    const found = missingPageParts([
      { fileId: "a", voice: horn("3") },
      { fileId: "b", voice: horn("4") },
      { fileId: "placed", voice: horn(), read: { name: "horn", part: "4" } },
      { fileId: "moved", voice: { name: "tuba" }, read: { name: "horn", part: "4" } },
    ])
    expect([...found]).toEqual([["placed", "4"]])
  })
})

it("reads the part from the name of a voice made by hand", () => {
  const found = missingPageParts([{ fileId: "a", voice: { name: "1 in bb", label: "1 in Bb" } }])
  expect([...found]).toEqual([["a", "1"]])
})

describe("names and merges from before the parts were known", () => {
  it("follow the voice when one part has it", () => {
    const moved = voiceIdsWithPart([horn("3"), horn("3"), { name: "tuba" }])
    expect(moveVoiceIds({ "horn|F|1|": "Horn 1", "tuba||1|": "Bass" }, moved)).toEqual({
      "horn|F|1||3": "Horn 1",
      "tuba||1|": "Bass",
    })
    expect(moveMergedIds({ "cornet||1|": "horn|F|1|" }, moved)).toEqual({ "cornet||1|": "horn|F|1||3" })
  })

  it("stay where they are when two parts have it, or a page has none", () => {
    expect(voiceIdsWithPart([horn("3"), horn("4")]).size).toBe(0)
    expect(voiceIdsWithPart([horn("3"), horn()]).size).toBe(0)
  })

  it("do not replace a newer name", () => {
    const moved = voiceIdsWithPart([horn("3")])
    expect(moveVoiceIds({ "horn|F|1|": "old", "horn|F|1||3": "new" }, moved)).toEqual({ "horn|F|1||3": "new" })
  })
})

describe("missingPartNumbers", () => {
  it("counts to the highest number on a sheet or on a list", () => {
    expect(missingPartNumbers(["1", "4", "super"], [])).toEqual([2, 3])
    expect(missingPartNumbers(["1", "2"], [undefined, 4])).toEqual([3, 4])
  })

  it("misses nothing in a set with no parts", () => {
    expect(missingPartNumbers([undefined, undefined], [5])).toEqual([])
  })
})

describe("a part in the voice's identity", () => {
  it("tells two parts apart, and changes no id without one", () => {
    expect(voiceNameId(horn())).toBe("horn|F|1|")
    expect(voiceNameId(horn("3"))).toBe("horn|F|1||3")
    expect(parseVoiceNameId("horn|F|1||solo 1")).toEqual({ name: "horn", key: "F", voice: 1, part: "solo 1" })
    expect(voiceSlot(horn("3"))).not.toBe(voiceSlot(horn("4")))
    expect(voiceSlot(horn())).toBe("horn|F|1|")
  })

  it("gives each part an expected voice of its own", () => {
    const scan = (part: string) => ({ ...horn(part), group: "horn" })
    const list = computeExpectedWithVariants([], [scan("3"), scan("4"), scan("3")])
    expect(list.map((e) => e.part)).toEqual(["3", "4"])
  })

  it("names the part where the voice stands alone", () => {
    expect(sharedVoiceHeading(horn("3"))).toBe("horn (F), Part 3")
    expect(headingWithoutPart("horn (F), Part 3", "3")).toBe("horn (F)")
    expect(sharedVoiceHeading({ name: "part 6", key: "Eb", voice: 1, label: "Part 6 in Eb", part: "6" })).toBe("Part 6 in Eb")
  })

  it("keeps the parts apart in the rescan list", () => {
    const page = (id: string, part: string) => ({
      id,
      noteSetId: "s",
      noteSetTitle: "Evening Song",
      pageCategory: "instrument" as const,
      assignedInstrument: horn(part),
      sortOrder: 0,
      updatedAt: null,
      rescanRequestedAt: new Date("2026-12-11T10:00:00Z"),
      rescanRequestedBy: null,
    })
    expect(groupRescanPages([page("a", "3"), page("b", "4")])[0].voices.map((v) => v.label)).toEqual([
      "horn (F), Part 3",
      "horn (F), Part 4",
    ])
  })

  it("is read from a name typed with Ny stemme, in a flex set only", () => {
    const input = { name: "Part 5 in F", group: "horn", voices: [] }
    const typed = (voices: Parameters<typeof resolveNewVoice>[0]["voices"]) => {
      const r = resolveNewVoice({ ...input, voices })
      return r.kind === "custom" || r.kind === "known" ? r.instrument.part : r.kind
    }
    expect(typed([{ instrument: horn("3"), heading: "horn (F), Part 3" }])).toBe("5")
    expect(typed([{ instrument: horn(), heading: "horn (F)" }])).toBeUndefined()
  })
})

describe("the status of a flex set", () => {
  const summary = { found: 4, total: 4, missing: [], short: [], hasOverview: false, hasFlexParts: true }

  it("counts its voices and asks for no overview page", () => {
    expect(parseVoiceSummary(summary)).toEqual(summary)
    expect(overviewVoiceCounts(summary)).toEqual({ voicesFound: 4, voicesTotal: 4 })
    const set = {
      pipelineStatus: "done",
      fileCount: 4,
      collecting: false,
      voiceSummary: summary,
      unreviewedPages: 1,
      latestApprovalAt: null,
      pagesAddedAt: null,
      latestPageAt: null,
      externalIngestStatus: "idle" as const,
      externalIngestedAt: null,
    }
    expect(noteSetStatusDetail(set, "in_review")).toBe("4 av 4 stemmer")
  })
})
