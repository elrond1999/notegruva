import { describe, expect, it } from "vitest"
import type { PageEntry } from "@/app/_components/types"
import { applyPatches } from "@/app/_components/save-queue"
import {
  assignVoice,
  markRescanPages,
  removeExpectedVoice,
  setCover,
  setVerdicts,
  swapVersion,
  unassignVoice,
  withoutPages,
} from "./set-view-patches"
import type { SetView } from "./use-background-saves"

function page(id: string, extra: Partial<PageEntry> = {}): PageEntry {
  return { id, name: id, jobId: "job", cleanStatus: "done", activeStage: null, ...extra }
}

const trumpet = { name: "trumpet", key: "Bb", voice: 1 }
const view = (): SetView => ({
  pages: [page("a"), page("b", { duplicateOfId: "a" }), page("c")],
  coverFileId: null,
  expectedInstruments: [
    { name: "horn", key: "F", voice: 1, source: "manual" },
    { name: "flute", key: "C", voice: 1 },
  ],
})

describe("set view patches", () => {
  it("a page put on a voice becomes an instrument page of its own", () => {
    const next = assignVoice("b", trumpet)(view())
    const b = next.pages.find((p) => p.id === "b")
    expect(b).toMatchObject({ assignedInstrument: trumpet, pageCategory: "instrument", duplicateOfId: null })
    expect(next.pages.find((p) => p.id === "a")).toEqual(page("a"))
  })

  it("a page taken off its voice loses voice and category", () => {
    const next = unassignVoice("a")(assignVoice("a", trumpet)(view()))
    expect(next.pages[0]).toMatchObject({ assignedInstrument: null, pageCategory: null })
  })

  it("moved pages leave with their hidden versions", () => {
    expect(withoutPages(["a"])(view()).pages.map((p) => p.id)).toEqual(["c"])
  })

  it("marks and clears rescan", () => {
    const marked = markRescanPages(["a", "c"], true)(view())
    expect(marked.pages.filter((p) => p.rescanRequestedAt).map((p) => p.id)).toEqual(["a", "c"])
    expect(markRescanPages(["a"], false)(marked).pages[0].rescanRequestedAt).toBeNull()
  })

  it("removes only the hand-made voice it names", () => {
    const next = removeExpectedVoice({ name: "horn", key: "F", voice: 1 })(view())
    expect(next.expectedInstruments?.map((e) => e.name)).toEqual(["flute"])
    // A voice the analysis found is not removed this way.
    const kept = removeExpectedVoice({ name: "flute", key: "C", voice: 1 })(view())
    expect(kept.expectedInstruments).toHaveLength(2)
  })

  describe("another version taken into use", () => {
    const onVoice = (): SetView => ({
      ...view(),
      coverFileId: "a",
      pages: [
        page("a", { assignedInstrument: trumpet, pageCategory: "instrument", sortOrder: 4, pageApprovedAt: "2026-12-01" }),
        page("b", { duplicateOfId: "a" }),
        page("b2", { duplicateOfId: "a" }),
        page("c"),
      ],
    })
    const byId = (v: SetView) => new Map(v.pages.map((p) => [p.id, p]))

    it("takes over the page's voice, place and cover", () => {
      const next = swapVersion("b", "a")(onVoice())
      const pages = byId(next)
      expect(pages.get("b")).toMatchObject({ duplicateOfId: null, assignedInstrument: trumpet, sortOrder: 4 })
      expect(pages.get("a")).toMatchObject({ duplicateOfId: "b", pageApprovedAt: null })
      expect(pages.get("b2")).toMatchObject({ duplicateOfId: "b" })
      expect(next.coverFileId).toBe("b")
    })

    it("changes nothing on a page that has it already", () => {
      const swapped = swapVersion("b", "a")(onVoice())
      expect(swapVersion("b", "a")(swapped)).toBe(swapped)
      expect(swapVersion("c", "a")(swapped)).toBe(swapped)
    })

    it("steps in for a version that is ignored", () => {
      const chosen = byId(setVerdicts([["a", "ignored"]], "b2")(onVoice()))
      expect(chosen.get("a")).toMatchObject({ duplicateOfId: "b2" })
      expect(chosen.get("a")?.ignoredAt).toBeTruthy()
      expect(chosen.get("b2")).toMatchObject({ duplicateOfId: null, assignedInstrument: trumpet })
      expect(byId(setVerdicts([["a", "ignored"]])(onVoice())).get("b")?.duplicateOfId).toBeNull()
    })
  })

  it("shows verdicts, and takes one away", () => {
    const approved = setVerdicts([["a", "approved"], ["c", "rescan"]])(view())
    expect(approved.pages.map((p) => [Boolean(p.pageApprovedAt), Boolean(p.rescanRequestedAt)])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ])
    expect(setVerdicts([["a", null]])(approved).pages[0].pageApprovedAt).toBeNull()
  })

  it("patches stack in the order they were made", () => {
    const shown = applyPatches(view(), [setCover("a"), withoutPages(["a"]), setCover("c")])
    expect(shown.coverFileId).toBe("c")
    expect(shown.pages.map((p) => p.id)).toEqual(["c"])
  })
})
