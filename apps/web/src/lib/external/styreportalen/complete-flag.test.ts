import { describe, expect, it } from "vitest"
import { entryCompleteFlag, voicesComplete } from "./complete-flag"
import type { IngestWarning } from "../types"

const summary = { found: 23, total: 23, missing: [], short: [], hasOverview: true }

describe("voicesComplete", () => {
  it("is true when every listed voice is there and none is short", () => {
    expect(voicesComplete(summary)).toBe(true)
  })

  it("is false when a voice is missing", () => {
    expect(
      voicesComplete({ ...summary, found: 21, missing: ["bassoon", "clarinet 2 (Bb)"] }),
    ).toBe(false)
  })

  it("is false when a voice looks short", () => {
    expect(voicesComplete({ ...summary, short: ["tuba"] })).toBe(false)
  })

  it("is false without an overview to count against", () => {
    expect(voicesComplete({ ...summary, hasOverview: false })).toBe(false)
  })

  it("is false for a set that holds only a score: it has no part", () => {
    expect(voicesComplete({ found: 0, total: 0, missing: [], short: [], hasOverview: true, scoreOnly: true })).toBe(false)
  })

  it("is false when the set was never summarised", () => {
    expect(voicesComplete(null)).toBe(false)
  })
})

describe("entryCompleteFlag", () => {
  const leftOut: IngestWarning = { kind: "create-failed", voice: "bassoon", message: "" }
  const kept: IngestWarning = { kind: "kept-existing", voice: "flute-1", message: "" }

  it("says Ja on our own entry when the set is complete", () => {
    expect(entryCompleteFlag({ voicesComplete: true, warnings: [], entryCreated: true })).toBe(true)
  })

  it("says Ja on the band's entry too when the set is complete", () => {
    expect(entryCompleteFlag({ voicesComplete: true, warnings: [], entryCreated: false })).toBe(true)
  })

  it("still says Ja when the entry kept its own file for a voice", () => {
    expect(entryCompleteFlag({ voicesComplete: true, warnings: [kept], entryCreated: true })).toBe(
      true,
    )
  })

  it("says Nei on our own entry when the set misses voices", () => {
    expect(entryCompleteFlag({ voicesComplete: false, warnings: [], entryCreated: true })).toBe(false)
  })

  it("says Nei on our own entry when a voice did not reach the portal", () => {
    expect(entryCompleteFlag({ voicesComplete: true, warnings: [leftOut], entryCreated: true })).toBe(
      false,
    )
  })

  it("says Nei on our own entry when a voice was held back as not approved", () => {
    const held = { kind: "not-approved" as const, voice: "horn F 1", message: "" }
    expect(entryCompleteFlag({ voicesComplete: true, warnings: [held], entryCreated: true })).toBe(
      false,
    )
  })

  it("says Ja when a voice went up without its pages nobody approved", () => {
    const trimmed = { kind: "pages-left-out" as const, voice: "horn F 1", message: "" }
    expect(entryCompleteFlag({ voicesComplete: true, warnings: [trimmed], entryCreated: true })).toBe(
      true,
    )
  })

  it("leaves the band's entry alone when the set misses voices", () => {
    expect(entryCompleteFlag({ voicesComplete: false, warnings: [], entryCreated: false })).toBe(null)
  })

  it("leaves an entry of unknown origin alone when the set misses voices", () => {
    expect(entryCompleteFlag({ voicesComplete: false, warnings: [], entryCreated: null })).toBe(null)
  })
})
