import { describe, it, expect } from "vitest"
import { draftOf, linkVersion, type DraftPage, type SetDraft } from "./set-draft"
import { mergeDraft } from "./set-draft-merge"
import { draftPage as page } from "../test/draft-page"

const TRUMPET = { name: "Trumpet", key: "Bb", voice: 2 }
const FLUTE = { name: "Flute", key: "C", voice: 1 }
const OBOE = { name: "Oboe", key: "C", voice: 1 }
const NOON = new Date("2026-12-22T12:00:00Z")
const minutes = (n: number) => new Date(NOON.getTime() + n * 60_000)

const auto = (instrument: unknown) =>
  ({
    pageCategory: "instrument",
    pageCategorySource: "auto",
    assignedInstrument: instrument,
    assignedInstrumentSource: "auto",
  }) as const
const manual = (instrument: unknown) =>
  ({
    pageCategory: "instrument",
    pageCategorySource: "manual",
    assignedInstrument: instrument,
    assignedInstrumentSource: "manual",
  }) as const

/**
 * A whole run: the set as it was read, what the run makes of it, and what a
 * person changed on the stored rows meanwhile.
 */
function run(
  read: DraftPage[],
  analyze: (draft: SetDraft, at: (id: string) => DraftPage) => void,
  meanwhile: Record<string, Partial<DraftPage>> = {},
): Record<string, DraftPage> {
  const draft = draftOf("set", "org", read)
  analyze(draft, (id) => {
    const found = draft.pages.get(id)
    if (!found) throw new Error(`no page ${id}`)
    return found
  })
  const now = read.map((p) => ({ ...p, ...meanwhile[p.id] }))
  const merged = mergeDraft(draft, now)
  if (!merged) throw new Error("the pages changed")
  return Object.fromEntries(merged.map((p) => [p.id, p]))
}

/** The analysis reads every page as this instrument. */
const reads = (instrument: unknown) => (draft: SetDraft) => {
  for (const p of draft.pages.values()) if (p.duplicateOfId === null && p.assignedInstrumentSource !== "manual") Object.assign(p, auto(instrument))
}

describe("mergeDraft", () => {
  it("gives the pages what the run found, when nobody touched them", () => {
    const set = run([page("a", auto(TRUMPET)), page("b")], reads(FLUTE))
    expect(set.a).toMatchObject(auto(FLUTE))
    expect(set.b).toMatchObject(auto(FLUTE))
  })

  it("keeps a voice and a category a person set during the run", () => {
    const set = run([page("a", auto(TRUMPET)), page("b", auto(TRUMPET))], reads(FLUTE), {
      a: manual(OBOE),
      b: { pageCategory: "cover", pageCategorySource: "manual", assignedInstrument: null, assignedInstrumentSource: null },
    })
    expect(set.a).toMatchObject(manual(OBOE))
    expect(set.b).toMatchObject({ pageCategory: "cover", pageCategorySource: "manual", assignedInstrument: null })
  })

  it("keeps a page off its voice when a person took it off during the run", () => {
    const off = { pageCategory: null, pageCategorySource: "manual", assignedInstrument: null, assignedInstrumentSource: null, voiceUnassignedAt: NOON } as const
    expect(run([page("a", auto(TRUMPET))], reads(TRUMPET), { a: off }).a).toMatchObject(off)
  })

  it("reads a page again that a person handed back to the analysis", () => {
    const back = { pageCategory: null, pageCategorySource: null, assignedInstrument: null, assignedInstrumentSource: null } as const
    const set = run([page("a", manual(OBOE))], () => {}, { a: back })
    expect(set.a).toMatchObject(back)
  })

  it("keeps verdicts given during the run, and a page ignored or included", () => {
    const set = run(
      [page("a"), page("b"), page("c"), page("d", { ignoredAt: NOON, ignoredSource: "auto" })],
      reads(FLUTE),
      {
        a: { pageApprovedAt: NOON },
        b: { rescanRequestedAt: NOON },
        c: { ignoredAt: NOON, ignoredSource: "manual" },
        d: { ignoredAt: null, ignoredSource: "manual" },
      },
    )
    expect(set.a.pageApprovedAt).toEqual(NOON)
    expect(set.b.rescanRequestedAt).toEqual(NOON)
    expect(set.c).toMatchObject({ ignoredAt: NOON, ignoredSource: "manual" })
    expect(set.d).toMatchObject({ ignoredAt: null, ignoredSource: "manual" })
  })

  it("keeps an order a person dragged the pages into during the run", () => {
    const set = run([page("a", { sortOrder: 0 }), page("b", { sortOrder: 1 })], (_, at) => {
      at("a").cleanAnalysis = { isBlank: false, pageOrder: { label: "1" } }
      at("b").sortOrder = 5
    }, { a: { sortOrder: 9, cleanAnalysis: { isBlank: false, pageOrder: { manual: true } } } })
    expect(set.a).toMatchObject({ sortOrder: 9, cleanAnalysis: { isBlank: false, pageOrder: { label: "1", manual: true } } })
    expect(set.b.sortOrder).toBe(5)
  })

  it("drops the mark of a dragged order when a person took it back during the run", () => {
    const set = run([page("a", { cleanAnalysis: { pageOrder: { manual: true, label: "1" } } })], () => {}, {
      a: { cleanAnalysis: { pageOrder: { label: "1" } } },
    })
    expect(set.a.cleanAnalysis).toEqual({ pageOrder: { label: "1" } })
  })

  describe("pages that came or went", () => {
    const draft = () => draftOf("set", "org", [page("a"), page("b"), page("bad", { status: "failed" })])

    it("fits the result to no other pages than the run read", () => {
      expect(mergeDraft(draft(), [page("a")])).toBeNull()
      expect(mergeDraft(draft(), [page("a"), page("b"), page("new")])).toBeNull()
      expect(mergeDraft(draft(), [page("a"), page("new")])).toBeNull()
      expect(mergeDraft(draft(), [page("a"), page("b", { status: "pending" })])).toBeNull()
    })

    it("stores the result while a new page is still being read", () => {
      const merged = mergeDraft(draft(), [page("a"), page("b"), page("new", { status: "processing", sortOrder: 7 })])
      expect(merged?.map((p) => [p.id, p.sortOrder])).toEqual([["a", 0], ["b", 0], ["new", 7]])
    })
  })

  describe("versions of one page", () => {
    /** The run finds that `old` is an older version of `new`, a trumpet. */
    const newWins = (draft: SetDraft, at: (id: string) => DraftPage) => {
      reads(TRUMPET)(draft)
      linkVersion(draft, "old", "new")
      Object.assign(at("old"), { pageCategory: null, pageCategorySource: null, assignedInstrument: null, assignedInstrumentSource: null })
      at("new").sortOrder = 3
    }
    const two = [page("old", { ...auto(TRUMPET), sortOrder: 1 }), page("new", { ...auto(TRUMPET), sortOrder: 2 })]

    it("links them as the run did", () => {
      const set = run(two, newWins)
      expect(set.new).toMatchObject({ duplicateOfId: null, sortOrder: 3, ...auto(TRUMPET) })
      expect(set.old).toMatchObject({ duplicateOfId: "new", assignedInstrument: null })
    })

    it("uses the one a person approved during the run, at the page's place", () => {
      const set = run(two, newWins, { old: { pageApprovedAt: NOON } })
      expect(set.old).toMatchObject({ duplicateOfId: null, pageApprovedAt: NOON, sortOrder: 3, ...auto(TRUMPET) })
      expect(set.new).toMatchObject({ duplicateOfId: "old", assignedInstrument: null })
    })

    it("uses the one a person picked during the run", () => {
      const linked = [two[0], page("new", { duplicateOfId: "old" })]
      const set = run(linked, newWins, { old: { duplicateOfId: "new", ...auto(null) }, new: { duplicateOfId: null, versionPickedAt: NOON, ...auto(TRUMPET) } })
      expect(set.new).toMatchObject({ duplicateOfId: null, versionPickedAt: NOON })
      expect(set.old.duplicateOfId).toBe("new")
    })

    it("lets the last word count when both were chosen", () => {
      const set = run(two, newWins, { old: { pageApprovedAt: minutes(1) }, new: { versionPickedAt: minutes(2) } })
      expect(set.new.duplicateOfId).toBeNull()
      expect(set.old).toMatchObject({ duplicateOfId: "new", pageApprovedAt: null })
    })

    it("uses another when the one the run chose was ignored meanwhile", () => {
      const set = run(two, newWins, { new: { ignoredAt: NOON, ignoredSource: "manual" } })
      expect(set.old).toMatchObject({ duplicateOfId: null, ...auto(TRUMPET) })
      expect(set.new).toMatchObject({ duplicateOfId: "old", ignoredAt: NOON })
    })

    it("puts a voice a person gave the older one on the one in use", () => {
      const set = run(two, newWins, { old: manual(OBOE) })
      expect(set.new).toMatchObject({ duplicateOfId: null, ...manual(OBOE) })
      expect(set.old.duplicateOfId).toBe("new")
    })

    it("leaves a page alone that a person said is no version of the other", () => {
      const linked = [page("old", { duplicateOfId: "new" }), page("new", auto(TRUMPET))]
      const set = run(linked, newWins, { old: { duplicateOfId: null, ...manual(FLUTE) } })
      expect(set.old).toMatchObject({ duplicateOfId: null, ...manual(FLUTE) })
      expect(set.new).toMatchObject({ duplicateOfId: null, ...auto(TRUMPET) })
    })

    it("does not take a swap for that: the page put in use was the other's version", () => {
      const linked = [page("old", { duplicateOfId: "new" }), page("new", auto(TRUMPET))]
      const set = run(linked, newWins, {
        old: { duplicateOfId: null, versionPickedAt: NOON, ...auto(TRUMPET) },
        new: { duplicateOfId: "old" },
      })
      expect(set.old).toMatchObject({ duplicateOfId: null, ...auto(TRUMPET) })
      expect(set.new.duplicateOfId).toBe("old")
    })
  })
})
