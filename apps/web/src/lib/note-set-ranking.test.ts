import { describe, expect, it } from "vitest"
import { parseNoteSetSortKey, sortNoteSetIds, voiceShare, type NoteSetRankInput } from "./note-set-ranking"

const set = (over: Partial<NoteSetRankInput>): NoteSetRankInput => ({
  status: "missing_voices",
  voicesFound: 0,
  voicesTotal: 0,
  fileCount: 0,
  changedAt: 0,
  ...over,
})

describe("voiceShare", () => {
  it("is unknown (-1) with no overview", () => {
    expect(voiceShare({ voicesFound: 3, voicesTotal: 0 })).toBe(-1)
  })
  it("caps at 1", () => {
    expect(voiceShare({ voicesFound: 20, voicesTotal: 18 })).toBe(1)
  })
})

describe("sortNoteSetIds", () => {
  it("closest: moving sets, then stage, then voice share, then pages", () => {
    const ranks = {
      fragment: set({ voicesFound: 1, voicesTotal: 0, fileCount: 2 }),
      half: set({ voicesFound: 9, voicesTotal: 18, fileCount: 30 }),
      nearly: set({ voicesFound: 16, voicesTotal: 18, fileCount: 40 }),
      nearlyBigger: set({ voicesFound: 16, voicesTotal: 18, fileCount: 50 }),
      ready: set({
        status: "in_review",
        voicesFound: 18,
        voicesTotal: 18,
        fileCount: 42,
      }),
      approved: set({
        status: "reviewed",
        voicesFound: 10,
        voicesTotal: 10,
        fileCount: 10,
      }),
      reading: set({ status: "processing", fileCount: 3 }),
      failed: set({ status: "failed", fileCount: 60 }),
    }
    expect(sortNoteSetIds(Object.keys(ranks), ranks, "closest")).toEqual([
      "reading",
      "approved",
      "ready",
      "nearlyBigger",
      "nearly",
      "half",
      "fragment",
      "failed",
    ])
  })

  it("closest: a set with an overview page goes above one without, whatever the stage, reviewed too", () => {
    const ranks = {
      readyNoOverview: set({ status: "in_review", voicesFound: 12, fileCount: 80 }),
      missingNoOverview: set({ voicesFound: 5, fileCount: 90 }),
      missing: set({ voicesFound: 2, voicesTotal: 18, fileCount: 4 }),
      ready: set({ status: "in_review", voicesFound: 18, voicesTotal: 18, fileCount: 40 }),
      approvedNoOverview: set({ status: "reviewed", voicesFound: 3, fileCount: 6 }),
      failed: set({ status: "failed", voicesFound: 9, voicesTotal: 18, fileCount: 60 }),
    }
    expect(sortNoteSetIds(Object.keys(ranks), ranks, "closest")).toEqual([
      "ready",
      "missing",
      "approvedNoOverview",
      "readyNoOverview",
      "missingNoOverview",
      "failed",
    ])
  })

  it("closest: a reviewed set holding only a cover sits below sets in review with an overview", () => {
    const ranks = {
      coverOnly: set({ status: "reviewed", fileCount: 1 }),
      missing: set({ voicesFound: 2, voicesTotal: 18, fileCount: 4 }),
      approved: set({ status: "reviewed", voicesFound: 10, voicesTotal: 10, fileCount: 10 }),
    }
    expect(sortNoteSetIds(Object.keys(ranks), ranks, "closest")).toEqual(["approved", "missing", "coverOnly"])
  })

  it("pages: most pages first", () => {
    const ranks = { a: set({ fileCount: 3 }), b: set({ fileCount: 30 }) }
    expect(sortNoteSetIds(["a", "b"], ranks, "pages")).toEqual(["b", "a"])
  })

  it("newest: latest change first", () => {
    const ranks = { a: set({ changedAt: 1 }), b: set({ changedAt: 5 }) }
    expect(sortNoteSetIds(["a", "b"], ranks, "newest")).toEqual(["b", "a"])
  })

  it("keeps sections apart under every key", () => {
    const ranks = {
      pub: set({ group: 1, fileCount: 99 }),
      work: set({ group: 0, fileCount: 1 }),
    }
    expect(sortNoteSetIds(["pub", "work"], ranks, "pages")).toEqual(["work", "pub"])
  })

  it("keeps ties and unknown ids in their given order", () => {
    const ranks = { a: set({}), b: set({}) }
    expect(sortNoteSetIds(["x", "b", "a"], ranks, "closest")).toEqual(["b", "a", "x"])
  })
})

describe("parseNoteSetSortKey", () => {
  it("falls back to closest", () => {
    expect(parseNoteSetSortKey("pages")).toBe("pages")
    expect(parseNoteSetSortKey("bogus")).toBe("closest")
    expect(parseNoteSetSortKey(null)).toBe("closest")
  })
})
