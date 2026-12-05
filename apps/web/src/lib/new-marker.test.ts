import { describe, expect, it } from "vitest"
import { newMarker } from "./new-marker.js"

const earlier = new Date("2026-10-16T10:00:00Z")
const later = new Date("2026-10-16T12:00:00Z")

describe("newMarker", () => {
  it("marks a set that arrived by batch and was never opened", () => {
    expect(newMarker({ ingestBatchId: "b1", pagesAddedAt: null, lastOpenedAt: null })).toBe("set")
  })

  it("marks new pages on a set that was never opened but got pages from a batch", () => {
    expect(newMarker({ ingestBatchId: null, pagesAddedAt: earlier, lastOpenedAt: null })).toBe("pages")
  })

  it("does not mark a set nobody uploaded into", () => {
    expect(newMarker({ ingestBatchId: null, pagesAddedAt: null, lastOpenedAt: null })).toBeNull()
  })

  it("clears once someone opened the set", () => {
    expect(newMarker({ ingestBatchId: "b1", pagesAddedAt: null, lastOpenedAt: later })).toBeNull()
    expect(newMarker({ ingestBatchId: null, pagesAddedAt: earlier, lastOpenedAt: later })).toBeNull()
  })

  it("marks pages added after the set was last opened", () => {
    expect(newMarker({ ingestBatchId: "b1", pagesAddedAt: later, lastOpenedAt: earlier })).toBe("pages")
  })
})
