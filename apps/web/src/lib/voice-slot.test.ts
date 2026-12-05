import { describe, it, expect } from "vitest"
import { voiceSlot } from "@/lib/voice-slot"

describe("voiceSlot", () => {
  it("keeps a T.C. edition of a fixed-clef instrument apart from the plain part", () => {
    // The Great Locomotive Chase (set 4AiMZ2mamfd97EJ2UltwG): "Tuba - 3" and
    // "B Tuba T. C. - 3" with the flat lost shared a slot, and voice-dedupe
    // folded the plain Tuba page 3 into the T.C. part.
    expect(voiceSlot({ name: "tuba", key: "", voice: 1 })).not.toBe(
      voiceSlot({ name: "tuba", key: "", voice: 1, clef: "treble" }),
    )
    expect(voiceSlot({ name: "trombone", key: "Bb", voice: 1, clef: "treble" })).not.toBe(
      voiceSlot({ name: "trombone", key: "Bb", voice: 1 }),
    )
  })

  it("keeps the clef out for baritone and euphonium", () => {
    // Their clef is often only template-detected on one of two scans of a
    // sheet; voice-dedupe's own guard keeps two known, different clefs apart.
    expect(voiceSlot({ name: "baritone", key: "", voice: 1, clef: "treble" })).toBe(
      voiceSlot({ name: "baritone", key: "", voice: 1 }),
    )
  })

  it("is name, key and voice otherwise", () => {
    expect(voiceSlot({ name: "trumpet", key: "Bb", voice: 2 })).toBe(voiceSlot({ name: "trumpet", key: "Bb", voice: 2 }))
    expect(voiceSlot({ name: "trumpet", key: "Bb", voice: 2 })).not.toBe(voiceSlot({ name: "trumpet", key: "Bb", voice: 1 }))
    expect(voiceSlot({ name: "trumpet", key: "Bb", voice: 1 })).not.toBe(voiceSlot({ name: "trumpet", key: "", voice: 1 }))
  })
})
