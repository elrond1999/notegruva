import { describe, expect, it } from "vitest"
import { countVoiceFilters, rowMatchesFilter } from "./voice-filter.js"

interface Page {
  rescanRequestedAt?: string | null
  pageApprovedAt?: string | null
  ignoredAt?: string | null
}

function row(pages: Page[], opts: { isOptional?: boolean; isStructurallyShort?: boolean } = {}) {
  return {
    pages: pages as never[],
    isOptional: opts.isOptional ?? false,
    isStructurallyShort: opts.isStructurallyShort ?? false,
  }
}

const seen = { pageApprovedAt: "2026-11-01T10:00:00Z" }
const rescan = { rescanRequestedAt: "2026-11-01T10:00:00Z" }
const unseen = {}

describe("rowMatchesFilter", () => {
  it("counts an empty voice as missing, unless the overview marks it optional", () => {
    expect(rowMatchesFilter(row([]), "missing")).toBe(true)
    expect(rowMatchesFilter(row([], { isOptional: true }), "missing")).toBe(false)
  })

  it("never counts an empty voice a person made by hand as missing", () => {
    expect(rowMatchesFilter({ ...row([]), source: "manual" }, "missing")).toBe(false)
    expect(rowMatchesFilter({ ...row([]), source: "overview" }, "missing")).toBe(true)
  })

  it("never calls an empty voice approved or unreviewed", () => {
    expect(rowMatchesFilter(row([]), "approved")).toBe(false)
    expect(rowMatchesFilter(row([]), "unreviewed")).toBe(false)
  })

  it("puts a voice in every group it belongs to", () => {
    const r = row([rescan, unseen], { isStructurallyShort: true })
    expect(rowMatchesFilter(r, "short")).toBe(true)
    expect(rowMatchesFilter(r, "rescan")).toBe(true)
    expect(rowMatchesFilter(r, "unreviewed")).toBe(true)
    expect(rowMatchesFilter(r, "approved")).toBe(false)
  })

  it("calls a voice approved only when every page is", () => {
    expect(rowMatchesFilter(row([seen, seen]), "approved")).toBe(true)
    expect(rowMatchesFilter(row([seen, unseen]), "approved")).toBe(false)
  })
})

describe("countVoiceFilters", () => {
  it("counts the voices each chip would show", () => {
    const counts = countVoiceFilters([row([]), row([seen]), row([rescan]), row([unseen, seen])])
    expect(counts).toEqual({ all: 4, missing: 1, short: 0, rescan: 1, unreviewed: 1, approved: 1 })
  })
})
