import { describe, it, expect } from "vitest"
import { countPageReview, reviewProgress, nextVerdict, pageVerdict, verdictColumns, versionVerdict, reviewDone, withPageVerdict } from "./page-verdict.js"

const none = {
  ignoredAt: null,
  rescanRequestedAt: null,
  rescanRequestedBy: null,
  pageApprovedAt: null,
  pageApprovedBy: null,
}
const t0 = new Date("2026-11-01T10:00:00Z")
const t1 = new Date("2026-11-02T10:00:00Z")

describe("page verdict", () => {
  it("reads one verdict, ignored first, then rescan", () => {
    expect(pageVerdict({})).toBeNull()
    expect(pageVerdict({ pageApprovedAt: "x" })).toBe("approved")
    expect(pageVerdict({ pageApprovedAt: "x", rescanRequestedAt: "x" })).toBe("rescan")
    expect(pageVerdict({ pageApprovedAt: "x", ignoredAt: "x" })).toBe("ignored")
  })

  it("gives a verdict and clears the other two", () => {
    const flagged = { ...none, rescanRequestedAt: t0, rescanRequestedBy: "a@x.no" }
    expect(verdictColumns("approved", flagged, "b@x.no", t1)).toEqual({
      ...none,
      pageApprovedAt: t1,
      pageApprovedBy: "b@x.no",
    })
    expect(verdictColumns(null, flagged, "b@x.no", t1)).toEqual(none)
  })

  it("keeps the first member and time of a mark the page already has", () => {
    const approved = { ...none, pageApprovedAt: t0, pageApprovedBy: "a@x.no" }
    expect(verdictColumns("approved", approved, "b@x.no", t1)).toEqual(approved)
  })

  it("makes an optimistic copy with only the new verdict", () => {
    const page = withPageVerdict({ pageApprovedAt: "x", rescanRequestedAt: null }, "ignored")
    expect(pageVerdict(page)).toBe("ignored")
    expect(page.pageApprovedAt).toBeNull()
  })

  it("counts pages that count: no duplicates, no ignored", () => {
    expect(
      countPageReview([
        { pageApprovedAt: "x" },
        { pageApprovedAt: "x", duplicateOfId: "p1" },
        { rescanRequestedAt: "x" },
        { ignoredAt: "x" },
        {},
      ]),
    ).toEqual({ total: 3, approved: 1, rescan: 1 })
  })

  it("counts the lightbox's progress: ignored pages out, pages in processing in", () => {
    expect(reviewProgress(["approved", "rescan", "ignored", null, "not-ready"])).toEqual({
      total: 4,
      approved: 1,
      rescan: 1,
    })
    expect(reviewProgress([])).toEqual({ total: 0, approved: 0, rescan: 0 })
  })
})

describe("verdict keys", () => {
  const inSet = { inSet: true }

  it("Enter, N and I switch their mark on and off", () => {
    expect(nextVerdict("approve", null, inSet)).toBe("approved")
    expect(nextVerdict("approve", "rescan", inSet)).toBe("approved")
    expect(nextVerdict("approve", "approved", inSet)).toBeNull()
    expect(nextVerdict("rescan", "approved", inSet)).toBe("rescan")
    expect(nextVerdict("rescan", "rescan", inSet)).toBeNull()
    expect(nextVerdict("ignore", "approved", inSet)).toBe("ignored")
    expect(nextVerdict("ignore", "ignored", inSet)).toBeNull()
  })

  it("outside a set only I works", () => {
    const staging = { inSet: false }
    expect(nextVerdict("approve", null, staging)).toBeUndefined()
    expect(nextVerdict("rescan", null, staging)).toBeUndefined()
    expect(nextVerdict("ignore", null, staging)).toBe("ignored")
  })
})

describe("versionVerdict", () => {
  it("an older version shows the page's rescan mark", () => {
    expect(versionVerdict(null, "rescan", false)).toBe("rescan")
  })

  it("ignore stays with each version", () => {
    expect(versionVerdict(null, "approved", false)).toBeNull()
    expect(versionVerdict(null, "ignored", false)).toBeNull()
    expect(versionVerdict("ignored", "rescan", false)).toBe("ignored")
  })

  it("only the version in use shows an approval", () => {
    expect(versionVerdict("approved", null, true)).toBe("approved")
    expect(versionVerdict("approved", "approved", false)).toBeNull()
    expect(versionVerdict("approved", "rescan", false)).toBe("rescan")
  })
})

describe("reviewDone", () => {
  it("is done when every page has a verdict, whichever it is", () => {
    expect(reviewDone(["approved", "rescan", "ignored"])).toBe(true)
    expect(reviewDone([])).toBe(true)
  })

  it("is open while a page has none", () => {
    expect(reviewDone(["approved", null, "ignored"])).toBe(false)
    expect(reviewDone([null])).toBe(false)
  })

  it("does not wait for pages still processing", () => {
    expect(reviewDone(["approved", "not-ready"])).toBe(true)
    expect(reviewDone(["not-ready", null])).toBe(false)
  })
})
