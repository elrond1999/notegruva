import { describe, it, expect } from "vitest"
import { parseHeldFiles } from "./email-hold.js"

describe("parseHeldFiles", () => {
  it("reads back a well-formed hold", () => {
    const held = [{ blobId: "abc", name: "side1.png", mimeType: "image/png", size: 1234 }]
    expect(parseHeldFiles(held)).toEqual(held)
  })

  it("keeps only the entries it can trust", () => {
    // The column is jsonb, so anything could be in there — a half-written hold
    // must not replay as a note set with a missing page.
    const mixed = [
      { blobId: "ok", name: "a.pdf", mimeType: "application/pdf", size: 10 },
      { blobId: "missing-size", name: "b.png", mimeType: "image/png" },
      { name: "no-blob", mimeType: "image/png", size: 1 },
      null,
      "nonsense",
    ]
    expect(parseHeldFiles(mixed).map((f) => f.blobId)).toEqual(["ok"])
  })

  it("treats a missing or non-array value as no hold", () => {
    expect(parseHeldFiles(null)).toEqual([])
    expect(parseHeldFiles(undefined)).toEqual([])
    expect(parseHeldFiles({ blobId: "x" })).toEqual([])
  })
})
