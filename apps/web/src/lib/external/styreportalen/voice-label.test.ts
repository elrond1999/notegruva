import { describe, expect, it } from "vitest"
import { buildNotefilFilename } from "./voice-label"

describe("buildNotefilFilename", () => {
  it("drops dots, since the portal only lets a file with one dot (name.pdf) be tagged", () => {
    expect(buildNotefilFilename("TROMBONE/BARITONE B.C./BASSOON")).toBe("TROMBONE BARITONE B C BASSOON")
    expect(`${buildNotefilFilename("Baritone B.C.")}.pdf`.split(".")).toHaveLength(2)
  })

  it("keeps a plain voice label as it is", () => {
    expect(buildNotefilFilename("clarinet Bb 1")).toBe("clarinet Bb 1")
  })
})
