import { describe, it, expect } from "vitest"
import { linkVoiceDuplicates } from "./run-analyze"
import { donePages, draftOf, linkVersion, pagesInUse, type DraftPage } from "./set-draft"
import { draftPage as page } from "../test/draft-page"

const TRUMPET = { name: "Trumpet", key: "Bb", voice: 2 }
const NOON = new Date("2026-12-22T12:00:00Z")
const hours = (n: number) => new Date(NOON.getTime() + n * 3_600_000)

const open = (pages: DraftPage[]) => draftOf("set", "org", pages)
const get = (draft: ReturnType<typeof open>, id: string) => {
  const found = draft.pages.get(id)
  if (!found) throw new Error(`no page ${id}`)
  return found
}

describe("a draft of a set", () => {
  it("starts without what the last analysis set, and keeps what a person set", () => {
    const draft = open([
      page("auto", { pageCategory: "instrument", pageCategorySource: "auto", assignedInstrument: TRUMPET, assignedInstrumentSource: "auto" }),
      page("manual", { pageCategory: "cover", pageCategorySource: "manual", assignedInstrument: TRUMPET, assignedInstrumentSource: "manual" }),
      page("older", { duplicateOfId: "auto" }),
    ])
    expect(get(draft, "auto")).toMatchObject({ pageCategory: null, pageCategorySource: null, assignedInstrument: null, assignedInstrumentSource: null })
    expect(get(draft, "manual")).toMatchObject({ pageCategory: "cover", assignedInstrument: TRUMPET })
    expect(get(draft, "older").duplicateOfId).toBeNull()
  })

  it("leaves a page a person ignored as it is, so it stays at its place", () => {
    const voice = { assignedInstrument: TRUMPET, assignedInstrumentSource: "auto" as const }
    const draft = open([
      page("by-hand", { ...voice, ignoredAt: NOON, ignoredSource: "manual" }),
      page("blank", { ...voice, ignoredAt: NOON, ignoredSource: "auto" }),
    ])
    expect(get(draft, "by-hand").assignedInstrument).toEqual(TRUMPET)
    expect(get(draft, "blank").assignedInstrument).toBeNull()
  })

  it("keeps the link of a version that was there when a person marked the page", () => {
    const draft = open([
      page("flagged", { rescanRequestedAt: NOON }),
      page("before", { duplicateOfId: "flagged", createdAt: hours(-1) }),
      page("after", { duplicateOfId: "flagged", createdAt: hours(1) }),
    ])
    expect(get(draft, "before").duplicateOfId).toBe("flagged")
    expect(get(draft, "after").duplicateOfId).toBeNull()
  })

  it("does not touch the pages as they were read", () => {
    const stored = page("a", { cleanAnalysis: { pageOrder: { label: "1" } }, assignedInstrument: TRUMPET })
    const draft = open([stored])
    Object.assign(get(draft, "a").cleanAnalysis as object, { pageOrder: {} })
    expect(draft.read.get("a")).toMatchObject({ cleanAnalysis: { pageOrder: { label: "1" } }, assignedInstrument: TRUMPET })
  })

  it("tells the pages to analyze from the ones the set shows", () => {
    const draft = open([page("a"), page("failed", { status: "failed" }), page("off", { ignoredAt: NOON, ignoredSource: "manual" })])
    linkVersion(draft, "failed", "a")
    expect(donePages(draft).map((p) => p.id)).toEqual(["a", "off"])
    expect(pagesInUse(draft).map((p) => p.id)).toEqual(["a"])
  })

  it("hands the pages out in the order the run has given them so far", () => {
    const draft = open([page("first", { sortOrder: 0 }), page("second", { sortOrder: 1 }), page("scan", { sortOrder: 900 })])
    // The dedupe stage lets a new scan take the place of the page it replaced.
    linkVersion(draft, "first", "scan")
    get(draft, "scan").sortOrder = 0
    expect(pagesInUse(draft).map((p) => p.id)).toEqual(["scan", "second"])
  })
})

describe("linkVoiceDuplicates", () => {
  const pair = (fileId: string, duplicateOfId: string) => ({
    fileId,
    duplicateOfId,
    slot: "trumpet|1",
    textSimilarity: 1,
    imageDistance: 0,
    fullTextSimilarity: 0,
  })
  const links = (draft: ReturnType<typeof open>) =>
    Object.fromEntries([...draft.pages.values()].map((p) => [p.id, p.duplicateOfId]))

  it("moves a demoted page's own duplicates along, so no chain forms", () => {
    const draft = open([page("primary"), page("demoted"), page("older"), page("other")])
    // The dedupe stage ran first and made `older` a duplicate of `demoted`.
    linkVersion(draft, "older", "demoted")

    linkVoiceDuplicates(draft, [pair("demoted", "primary")])

    expect(links(draft)).toEqual({ primary: null, demoted: "primary", older: "primary", other: null })
  })

  it("takes the approval off a page that becomes an older version", () => {
    const draft = open([page("primary", { pageApprovedAt: NOON }), page("demoted", { pageApprovedAt: NOON })])
    linkVoiceDuplicates(draft, [pair("demoted", "primary")])
    expect(get(draft, "demoted").pageApprovedAt).toBeNull()
    expect(get(draft, "primary").pageApprovedAt).toEqual(NOON)
  })

  it("follows a page that is demoted in the same pass", () => {
    const draft = open([page("a"), page("b"), page("c")])
    linkVoiceDuplicates(draft, [pair("c", "b"), pair("b", "a")])
    expect(links(draft)).toEqual({ a: null, b: "a", c: "a" })
  })
})
