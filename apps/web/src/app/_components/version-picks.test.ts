import { describe, it, expect } from "vitest"
import { pickVersion, prunePicks, undoPick, type VersionPicks } from "./version-picks"

const none: VersionPicks = new Map()

describe("pickVersion", () => {
  it("replaces the version the set has in use", () => {
    const pick = pickVersion(none, "new", "old")
    expect(pick).toMatchObject({ keep: "old", demote: "new" })
    expect([...pick!.picks]).toEqual([["new", "old"]])
  })

  it("replaces the last pick, not the version on screen from the server", () => {
    const pick = pickVersion(new Map([["new", "old"]]), "new", "older")
    expect(pick).toMatchObject({ keep: "older", demote: "old" })
  })

  it("goes back to the server's version with no entry left", () => {
    const pick = pickVersion(new Map([["new", "old"]]), "new", "new")
    expect(pick).toMatchObject({ keep: "new", demote: "old" })
    expect(pick!.picks.size).toBe(0)
  })

  it("has nothing to save for the version in use", () => {
    expect(pickVersion(none, "new", "new")).toBeNull()
    expect(pickVersion(new Map([["new", "old"]]), "new", "old")).toBeNull()
  })
})

describe("undoPick", () => {
  it("shows the version before the failed pick", () => {
    expect(undoPick(new Map([["new", "old"]]), "new", { keep: "old", demote: "new" }).size).toBe(0)
    expect([...undoPick(none, "new", { keep: "new", demote: "old" })]).toEqual([["new", "old"]])
  })

  it("leaves a later pick alone", () => {
    const later: VersionPicks = new Map([["new", "older"]])
    expect(undoPick(later, "new", { keep: "old", demote: "new" })).toBe(later)
  })
})

describe("prunePicks", () => {
  const picks: VersionPicks = new Map([["new", "old"]])

  it("keeps a pick until a render has it", () => {
    expect(prunePicks(picks, [{ id: "new" }, { id: "old", duplicateOfId: "new" }])).toBe(picks)
  })

  it("drops it once the picked version is the one in use", () => {
    expect(prunePicks(picks, [{ id: "old" }, { id: "new", duplicateOfId: "old" }]).size).toBe(0)
  })
})
