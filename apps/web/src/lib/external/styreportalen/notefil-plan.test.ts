import { describe, expect, it } from "vitest"
import type { AssignedInstrument } from "@/app/_components/types"
import type { ExternalPart } from "../types"
import {
  COVER_KEY,
  SCORE_KEY,
  choosePages,
  diffNotefils,
  partFingerprint,
  partsSentSince,
  planNotefils,
  readExternalParts,
  recordPart,
  summarizeChanges,
} from "./notefil-plan"
import type { PlanFile } from "./notefil-plan"
import { voiceNameId } from "@/lib/voice-names"

function page(
  fileId: string,
  sortOrder: number,
  assignedInstrument: Partial<AssignedInstrument> | null,
  contentHash = `hash-${fileId}`,
): PlanFile {
  return {
    fileId,
    pageCategory: assignedInstrument ? "instrument" : "cover",
    assignedInstrument: assignedInstrument as AssignedInstrument | null,
    sortOrder,
    contentHash,
  }
}

/** A page with the order hints the analysis stored for it (`clean_analysis.pageOrder`). */
function hinted(file: PlanFile, pageOrder: { page?: number; first?: boolean; bar?: number }): PlanFile {
  return { ...file, analysis: { pageOrder } as NonNullable<PlanFile["analysis"]> }
}

const clarinet1 = { group: "clarinet", name: "clarinet", key: "Bb", voice: 1 }
const clarinet2 = { group: "clarinet", name: "clarinet", key: "Bb", voice: 2 }

function uploaded(
  plans: ReturnType<typeof planNotefils>,
  key: string,
  notefilId: string,
): ExternalPart {
  const plan = plans.find((p) => p.key === key)
  if (!plan) throw new Error(`no plan for ${key}`)
  return { key, label: key, notefilId, fingerprint: plan.fingerprint, uploadedAt: "2026-10-01" }
}

describe("planNotefils", () => {
  it("makes one part per voice, pages in display order, and leaves the cover out", () => {
    const plans = planNotefils([
      page("c", 0, null),
      page("a2", 3, clarinet1),
      page("b", 2, clarinet2),
      page("a1", 1, clarinet1),
    ])
    expect(plans.map((p) => [p.key, p.files.map((f) => f.fileId)])).toEqual([
      ["clarinet Bb 1", ["a1", "a2"]],
      ["clarinet Bb 2", ["b"]],
    ])
    expect(plans.some((p) => p.stemme === "Partitur")).toBe(false)
  })

  it("puts a voice's pages in the order the set's page shows, not in scan order", () => {
    // A stack fed with the back sides first: page 2 was scanned before page 1.
    const plans = planNotefils([
      hinted(page("back", 1, clarinet1), { page: 2 }),
      hinted(page("front", 2, clarinet1), { first: true }),
      hinted(page("late", 3, clarinet2), { bar: 60 }),
      hinted(page("early", 4, clarinet2), { bar: 12 }),
    ])
    expect(plans.map((p) => [p.key, p.files.map((f) => f.fileId)])).toEqual([
      ["clarinet Bb 1", ["front", "back"]],
      ["clarinet Bb 2", ["early", "late"]],
    ])
  })

  it("gives a voice the same order whatever order its pages come in", () => {
    const pages = [
      hinted(page("p3", 1, clarinet1), { page: 3 }),
      hinted(page("p1", 2, clarinet1), { first: true }),
      hinted(page("p2", 3, clarinet1), { page: 2 }),
    ]
    const order = (files: PlanFile[]) => planNotefils(files)[0].files.map((f) => f.fileId)
    expect(order(pages)).toEqual(["p1", "p2", "p3"])
    expect(order([...pages].reverse())).toEqual(["p1", "p2", "p3"])
  })

  it("keeps the score in scan order, as the set's page shows it", () => {
    const score = (fileId: string, sortOrder: number, pageNumber: number): PlanFile =>
      hinted({ ...page(fileId, sortOrder, null), pageCategory: "score" }, { page: pageNumber })
    const plans = planNotefils([score("s2", 2, 1), score("s1", 1, 2)])
    expect(plans[0].key).toBe(SCORE_KEY)
    expect(plans[0].files.map((f) => f.fileId)).toEqual(["s1", "s2"])
  })

  it("drops overview pages and instrument pages without a voice", () => {
    const overview: PlanFile = { ...page("o", 0, null), pageCategory: "overview" }
    const unassigned: PlanFile = { ...page("u", 1, null), pageCategory: "instrument" }
    expect(planNotefils([overview, unassigned])).toEqual([])
  })

  it("sends the score as one Partitur part, its pages in scan order, and no cover", () => {
    const score = (fileId: string, sortOrder: number): PlanFile => ({
      fileId,
      pageCategory: "score",
      assignedInstrument: null,
      sortOrder,
      contentHash: `hash-${fileId}`,
    })
    const plans = planNotefils([page("c", 0, null), score("s2", 3), score("s1", 2), page("a1", 5, clarinet1)])
    expect(plans.map((p) => p.key)).toEqual([SCORE_KEY, "clarinet Bb 1"])
    const plan = plans.find((p) => p.key === SCORE_KEY)
    expect(plan).toMatchObject({ filename: "Partitur", gruppe: "Dirigent", stemme: "Partitur" })
    expect(plan?.files.map((f) => f.fileId)).toEqual(["s1", "s2"])
  })

  it("sends a set that has only a score", () => {
    const plans = planNotefils([
      { fileId: "s1", pageCategory: "score", assignedInstrument: null, sortOrder: 1, contentHash: "h" },
    ])
    expect(plans.map((p) => p.key)).toEqual([SCORE_KEY])
  })

  it("keeps voices that differ only by clef in separate notefils", () => {
    // Et lys imot mørketida: a solo euphonium in B.C. and one in T.C.
    const bc = { group: "baryton-euphonium", name: "euphonium", key: "", voice: 0, clef: "bass" }
    const tc = { ...bc, clef: "treble" }
    const plans = planNotefils([page("b", 1, bc), page("t", 2, tc), page("k", 3, clarinet1)])
    expect(plans.map((p) => [p.key, p.files.map((f) => f.fileId)])).toEqual([
      ["euphonium solo BC", ["b"]],
      ["euphonium solo TC", ["t"]],
      // A voice with no clash keeps the key earlier syncs recorded.
      ["clarinet Bb 1", ["k"]],
    ])
  })

  it("keeps a page with no clef read in the same notefil as its voice", () => {
    // Home for Christmas: one tenor sax page read as treble clef, the other
    // with no clef read. One voice, not a new "tenor sax TC" beside it.
    const plain = { group: "saksofon", name: "tenor sax", key: "", voice: 1 }
    const treble = { ...plain, clef: "treble" }
    const plans = planNotefils([page("p", 1, plain), page("t", 2, treble)])
    expect(plans.map((p) => [p.key, p.files.map((f) => f.fileId)])).toEqual([["tenor sax 1", ["p", "t"]]])
  })

  it("still splits by clef when two clefs were read, with an unread page on the plain label", () => {
    const bc = { group: "baryton-euphonium", name: "euphonium", key: "", voice: 0, clef: "bass" }
    const tc = { ...bc, clef: "treble" }
    const { clef: _clef, ...none } = bc
    const plans = planNotefils([page("b", 1, bc), page("t", 2, tc), page("n", 3, none)])
    expect(plans.map((p) => [p.key, p.files.map((f) => f.fileId)])).toEqual([
      ["euphonium solo BC", ["b"]],
      ["euphonium solo TC", ["t"]],
      ["euphonium solo", ["n"]],
    ])
  })
})

describe("diffNotefils", () => {
  const files = [page("c", 0, null), page("a1", 1, clarinet1), page("b", 2, clarinet2)]
  const plans = planNotefils(files)

  it("sends everything on a first sync", () => {
    const changes = summarizeChanges(diffNotefils(plans, []))
    expect(changes).toEqual({
      added: ["clarinet Bb 1", "clarinet Bb 2"],
      changed: [],
      unchanged: 0,
      held: [],
      heldInArchive: [],
      trimmed: {},
    })
  })

  it("sends only a voice that was missing last time", () => {
    const parts = [uploaded(plans, "clarinet Bb 1", "n2")]
    expect(summarizeChanges(diffNotefils(plans, parts))).toEqual({
      added: ["clarinet Bb 2"],
      changed: [],
      unchanged: 1,
      held: [],
      heldInArchive: [],
      trimmed: {},
    })
  })

  it("does not touch a cover an earlier sync uploaded", () => {
    const cover: ExternalPart = {
      key: COVER_KEY, label: "Partitur", notefilId: "n0", fingerprint: "f", uploadedAt: "2026-10-01",
    }
    const planned = diffNotefils(plans, [cover])
    expect(planned.map((p) => p.plan.key)).not.toContain(COVER_KEY)
  })

  it("replaces a voice whose page was swapped for a better scan", () => {
    const parts = plans.map((p, i) => uploaded(plans, p.key, `n${i}`))
    const better = planNotefils([files[0], page("a1-better", 1, clarinet1), files[2]])
    const planned = diffNotefils(better, parts)
    expect(summarizeChanges(planned)).toEqual({
      added: [],
      changed: ["clarinet Bb 1"],
      unchanged: 1,
      held: [],
      heldInArchive: [],
      trimmed: {},
    })
    expect(planned.find((p) => p.change === "changed")?.previous?.notefilId).toBe("n0")
  })

  it("replaces a voice whose page was edited in place (same page, new bytes)", () => {
    const parts = plans.map((p, i) => uploaded(plans, p.key, `n${i}`))
    const rotated = planNotefils([files[0], page("a1", 1, clarinet1, "rotated"), files[2]])
    expect(summarizeChanges(diffNotefils(rotated, parts)).changed).toEqual(["clarinet Bb 1"])
  })

  it("replaces a voice when a page is added or the order changes", () => {
    const two = planNotefils([page("x", 1, clarinet1), page("y", 2, clarinet1)])
    const parts = [uploaded(two, "clarinet Bb 1", "n1")]
    const added = planNotefils([page("x", 1, clarinet1), page("y", 2, clarinet1), page("z", 3, clarinet1)])
    const swapped = planNotefils([page("x", 2, clarinet1), page("y", 1, clarinet1)])
    expect(summarizeChanges(diffNotefils(added, parts)).changed).toEqual(["clarinet Bb 1"])
    expect(summarizeChanges(diffNotefils(swapped, parts)).changed).toEqual(["clarinet Bb 1"])
  })

  it("replaces a voice that went up in scan order once the set's page shows another order", () => {
    const back = hinted(page("back", 1, clarinet1), { page: 2 })
    const front = hinted(page("front", 2, clarinet1), { first: true })
    const other = [page("x", 3, clarinet2), page("y", 4, clarinet2)]
    const plans = planNotefils([back, front, ...other])
    // What an upload from before recorded: the same pages, in scan order.
    const parts = plans.map((p, i) => ({
      ...uploaded(plans, p.key, `n${i}`),
      fingerprint: partFingerprint([...p.files].sort((a, b) => a.sortOrder - b.sortOrder)),
    }))
    const changes = summarizeChanges(diffNotefils(plans, parts))
    expect(changes.changed).toEqual(["clarinet Bb 1"])
    // A voice whose shown order is its scan order is left alone.
    expect(changes.unchanged).toBe(1)
  })

  it("never replaces a voice the entry already had (kept), even when our pages change", () => {
    const parts = plans.map((p, i) => ({ ...uploaded(plans, p.key, `n${i}`), notefilId: null, kept: true }))
    const better = planNotefils([files[0], page("a1-better", 1, clarinet1), files[2]])
    expect(summarizeChanges(diffNotefils(better, parts))).toEqual({
      added: [],
      changed: [],
      unchanged: 2,
      held: [],
      heldInArchive: [],
      trimmed: {},
    })
  })

  it("leaves a voice that is gone from Notegruva out of the plan (never deleted)", () => {
    const parts = plans.map((p, i) => uploaded(plans, p.key, `n${i}`))
    const fewer = planNotefils(files.slice(0, 2))
    expect(summarizeChanges(diffNotefils(fewer, parts))).toEqual({
      added: [],
      changed: [],
      unchanged: 1,
      held: [],
      heldInArchive: [],
      trimmed: {},
    })
  })
})

describe("recordPart", () => {
  it("replaces the record with the same key and keeps the rest", () => {
    const a: ExternalPart = { key: "a", label: "A", notefilId: "1", fingerprint: "f1", uploadedAt: "" }
    const b: ExternalPart = { key: "b", label: "B", notefilId: "2", fingerprint: "f2", uploadedAt: "" }
    const a2 = { ...a, notefilId: "3", fingerprint: "f3" }
    expect(recordPart([a, b], a2)).toEqual([b, a2])
  })
})

describe("readExternalParts", () => {
  it("reads stored parts and drops malformed rows", () => {
    expect(
      readExternalParts([
        { key: "a", label: "A", notefilId: "1", fingerprint: "f", uploadedAt: "t" },
        { key: "b", fingerprint: "f" },
        { key: "c", label: "C", notefilId: null, fingerprint: "f", uploadedAt: "t", kept: true },
        { label: "no key" },
        "junk",
      ]),
    ).toEqual([
      { key: "a", label: "A", notefilId: "1", fingerprint: "f", uploadedAt: "t" },
      { key: "b", label: "b", notefilId: null, fingerprint: "f", uploadedAt: "" },
      { key: "c", label: "C", notefilId: null, fingerprint: "f", uploadedAt: "t", kept: true },
    ])
    expect(readExternalParts(null)).toEqual([])
  })
})

describe("partsSentSince", () => {
  it("counts the parts uploaded since the run started, not kept or earlier ones", () => {
    const part = (key: string, uploadedAt: string, kept?: boolean): ExternalPart => ({
      key,
      label: key,
      notefilId: null,
      fingerprint: "f",
      uploadedAt,
      ...(kept ? { kept } : {}),
    })
    const since = new Date("2026-10-28T08:00:00Z")
    expect(
      partsSentSince(
        [
          part("earlier", "2026-10-27T10:00:00.000Z"),
          part("a", "2026-10-28T08:01:00.000Z"),
          part("b", "2026-10-28T08:02:00.000Z"),
          part("kept", "2026-10-28T08:00:30.000Z", true),
          part("unknown", ""),
        ],
        since,
      ),
    ).toBe(2)
  })
})

describe("renamed voices", () => {
  const renamed = { [voiceNameId(clarinet1)]: "Klarinett I (solo)" }

  it("uploads a renamed voice under its name, keeping key and stemme", () => {
    const plans = planNotefils([page("a", 1, clarinet1), page("b", 2, clarinet2)], renamed)
    expect(plans.map((p) => [p.key, p.filename, p.stemme])).toEqual([
      ["clarinet Bb 1", "Klarinett I (solo)", "clarinet Bb 1"],
      ["clarinet Bb 2", "clarinet Bb 2", "clarinet Bb 2"],
    ])
  })

  it("never gives two parts the same file name", () => {
    const names = { [voiceNameId(clarinet2)]: "clarinet Bb 1" }
    const plans = planNotefils([page("a", 1, clarinet1), page("b", 2, clarinet2)], names)
    expect(plans.map((p) => p.filename)).toEqual(["clarinet Bb 1", "clarinet Bb 1 (clarinet Bb 2)"])
  })

  it("re-uploads a part when its voice is renamed, not before", () => {
    const files = [page("a", 1, clarinet1)]
    const before = planNotefils(files)
    const parts = [uploaded(before, "clarinet Bb 1", "n1")]
    // An old part has no file name: it was named after its key.
    expect(diffNotefils(before, parts)[0].change).toBe("unchanged")
    expect(diffNotefils(planNotefils(files, renamed), parts)[0].change).toBe("changed")
    const after = planNotefils(files, renamed)
    const recorded = [{ ...parts[0], filename: "Klarinett I (solo)" }]
    expect(diffNotefils(after, recorded)[0].change).toBe("unchanged")
  })

  it("reads the stored file name back", () => {
    const [part] = readExternalParts([
      { key: "k", label: "l", filename: "Klarinett I", notefilId: null, fingerprint: "f", uploadedAt: "" },
    ])
    expect(part.filename).toBe("Klarinett I")
  })
})

describe("choosePages", () => {
  const approve = (f: PlanFile): PlanFile => ({ ...f, approved: true })
  const euphBC = { group: "baryton-euphonium", name: "euphonium", key: "", voice: 0, clef: "bass" }
  const euphTC = { ...euphBC, clef: "treble" }

  it("sends every part with all", () => {
    const plans = planNotefils([page("a1", 1, clarinet1), page("b", 2, clarinet2)])
    expect(choosePages(plans, "all")).toEqual({ send: plans, held: [], trimmed: {} })
  })

  it("sends a part with only its approved pages, and holds one with none", () => {
    const plans = planNotefils([
      approve(page("a1", 1, clarinet1)),
      page("a2", 2, clarinet1),
      page("b", 3, clarinet2),
      approve({ ...page("s", 0, null), pageCategory: "score" }),
    ])
    const { send, held, trimmed } = choosePages(plans, "approved")
    expect(send.map((p) => p.key)).toEqual([SCORE_KEY, "clarinet Bb 1"])
    expect(send[1].files.map((f) => f.fileId)).toEqual(["a1"])
    expect(send[1].fingerprint).toBe(partFingerprint([send[1].files[0]]))
    expect(held.map((p) => p.key)).toEqual(["clarinet Bb 2"])
    expect(trimmed).toEqual({ "clarinet Bb 1": { sent: 1, total: 2 } })
    const changes = summarizeChanges(diffNotefils(send, []), held, trimmed)
    expect(changes.held).toEqual(["clarinet Bb 2"])
    expect(changes.heldInArchive).toEqual([])
    expect(changes.trimmed).toEqual({ "clarinet Bb 1": { sent: 1, total: 2 } })
  })

  it("holds a trimmed part rather than replace a longer file in the entry", () => {
    const plans = planNotefils([approve(page("a1", 1, clarinet1)), page("a2", 2, clarinet1)])
    const prev = (pages?: number): ExternalPart => ({
      key: "clarinet Bb 1",
      label: "Clarinet 1",
      notefilId: "n",
      fingerprint: "old",
      uploadedAt: "",
      ...(pages === undefined ? {} : { pages }),
    })
    const longer = choosePages(plans, "approved", [prev(2)])
    expect(longer.held.map((p) => p.key)).toEqual(["clarinet Bb 1"])
    const changes = summarizeChanges(diffNotefils(longer.send, [prev(2)]), longer.held, longer.trimmed, [prev(2)])
    expect(changes.heldInArchive).toEqual(["clarinet Bb 1"])
    // An upload from before the page count was recorded: length unknown.
    expect(choosePages(plans, "approved", [prev()]).held).toHaveLength(1)
    expect(choosePages(plans, "approved", [prev(1)]).send.map((p) => p.key)).toEqual(["clarinet Bb 1"])
    // The band's own file is never replaced anyway; it does not hold ours.
    expect(choosePages(plans, "approved", [{ ...prev(), kept: true }]).held).toHaveLength(0)
  })

  it("does not list a trimmed part that is unchanged since the last sync", () => {
    const plans = planNotefils([approve(page("a1", 1, clarinet1)), page("a2", 2, clarinet1)])
    const { send, held, trimmed } = choosePages(plans, "approved")
    const sent: ExternalPart = {
      key: "clarinet Bb 1",
      label: "Clarinet 1",
      filename: send[0].filename,
      notefilId: "n",
      fingerprint: send[0].fingerprint,
      uploadedAt: "",
      pages: 1,
    }
    const again = choosePages(plans, "approved", [sent])
    expect(again.held).toHaveLength(0)
    const changes = summarizeChanges(diffNotefils(again.send, [sent]), held, again.trimmed)
    expect(changes.unchanged).toBe(1)
    expect(changes.trimmed).toEqual({})
    expect(trimmed).toEqual({ "clarinet Bb 1": { sent: 1, total: 2 } })
  })

  it("keeps the part keys of the whole set when a part is held", () => {
    // Held after planning: the euphonium that is sent keeps its clef in the
    // key, as it had when both went up.
    const plans = planNotefils([approve(page("bc", 1, euphBC)), page("tc", 2, euphTC)])
    const { send } = choosePages(plans, "approved")
    expect(send.map((p) => p.key)).toEqual([plans[0].key])
    expect(plans[0].key).not.toBe(planNotefils([page("bc", 1, euphBC)])[0].key)
  })
})
