import { describe, it, expect } from "vitest"
import { firstClaimRow } from "./claim-row.js"

describe("firstClaimRow", () => {
  const row = {
    id: "f1",
    original_name: "page-1.png",
    sort_order: 100,
    cleaned_blob_url: "s3://cleaned/f1",
    clean_analysis: { imageType: "sheet" },
    source_id: null,
    source_page_number: null,
  }

  it("maps a QueryResult ({ rows }) row to a ClaimedFile", () => {
    expect(firstClaimRow({ rows: [row] })).toEqual({
      id: "f1",
      originalName: "page-1.png",
      sortOrder: 100,
      cleanedBlobUrl: "s3://cleaned/f1",
      cleanAnalysis: { imageType: "sheet" },
      sourceId: null,
      sourcePageNumber: null,
      rerunMode: null,
      takenOver: false,
      staleClaims: 0,
    })
  })

  it("maps a bare-array result row to a ClaimedFile", () => {
    expect(firstClaimRow([row])).toEqual({
      id: "f1",
      originalName: "page-1.png",
      sortOrder: 100,
      cleanedBlobUrl: "s3://cleaned/f1",
      cleanAnalysis: { imageType: "sheet" },
      sourceId: null,
      sourcePageNumber: null,
      rerunMode: null,
      takenOver: false,
      staleClaims: 0,
    })
  })

  it("preserves a null cleaned_blob_url (raw-only file → full pipeline)", () => {
    const claimed = firstClaimRow({ rows: [{ ...row, cleaned_blob_url: null }] })
    expect(claimed?.cleanedBlobUrl).toBeNull()
  })

  it("maps source-PDF fan-out fields (render this page from the shared source)", () => {
    const claimed = firstClaimRow({
      rows: [{ ...row, cleaned_blob_url: null, source_id: "src9", source_page_number: 7 }],
    })
    expect(claimed?.sourceId).toBe("src9")
    expect(claimed?.sourcePageNumber).toBe(7)
    expect(claimed?.cleanedBlobUrl).toBeNull()
  })

  it("says when the claim took the page over from a dead worker", () => {
    const claimed = firstClaimRow({ rows: [{ ...row, taken_over: true, stale_claims: 2 }] })
    expect(claimed?.takenOver).toBe(true)
    expect(claimed?.staleClaims).toBe(2)
  })

  it("maps a re-run mode, and nothing else, to rerunMode", () => {
    expect(firstClaimRow({ rows: [{ ...row, rerun_mode: "raw" }] })?.rerunMode).toBe("raw")
    // The mode of the removed "Kjør AI OCR": the page is read on the usual path.
    expect(firstClaimRow({ rows: [{ ...row, rerun_mode: "vision" }] })?.rerunMode).toBeNull()
    expect(firstClaimRow({ rows: [{ ...row, rerun_mode: "other" }] })?.rerunMode).toBeNull()
  })

  it("returns null when the claim updated no row (queue dry)", () => {
    expect(firstClaimRow({ rows: [] })).toBeNull()
    expect(firstClaimRow([])).toBeNull()
  })

  it("returns null for unrecognized / empty result shapes", () => {
    expect(firstClaimRow(undefined)).toBeNull()
    expect(firstClaimRow(null)).toBeNull()
    expect(firstClaimRow({})).toBeNull()
  })
})
