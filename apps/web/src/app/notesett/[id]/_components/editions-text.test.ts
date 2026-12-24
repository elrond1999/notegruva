import { describe, expect, it } from "vitest"
import { mergeBack, mergeBackDisabled } from "./editions-text"

const to = { id: "flex", title: "Loch Lomond (flex)", relation: "to" as const, settled: true }
const from = { id: "band", title: "Loch Lomond", relation: "from" as const, settled: true }

describe("Slå sammen igjen", () => {
  it("puts the split pages back where they came from, from either set's page", () => {
    expect(mergeBack("band", to)).toEqual({ sourceId: "flex", targetId: "band" })
    expect(mergeBack("flex", from)).toEqual({ sourceId: "flex", targetId: "band" })
  })

  it("waits for the set that goes away", () => {
    expect(mergeBackDisabled(to, true)).toBeNull()
    expect(mergeBackDisabled({ ...to, settled: false }, false)).not.toBeNull()
    expect(mergeBackDisabled(from, true)).not.toBeNull()
    expect(mergeBackDisabled({ ...from, settled: false }, false)).toBeNull()
  })
})
