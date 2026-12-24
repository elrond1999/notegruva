import { describe, expect, it } from "vitest"
import { applyPatches } from "@/app/_components/save-queue"
import type { StagingArea, StagingPage } from "@/lib/staging-area"
import {
  ignoreStagedPages,
  lightboxPatch,
  rescanStagedPages,
  withoutStagedPages,
  withoutSuggestion,
} from "./staging-patches"

const page = (id: string, batchId = "b1"): StagingPage => ({
  id,
  batchId,
  name: `${id}.png`,
  status: "done",
  updatedAt: null,
  hasOriginal: false,
  duplicateIds: [],
})

const area = (): StagingArea => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => page(id))
  return {
    ocrTextByPageId: {},
    suggestions: [{ setIds: ["loch"], pages: [page("s1"), page("s2", "gone")], reasons: [] }],
    sections: [
      {
        batchId: "b1",
        channel: "sftp",
        label: "Skanning fra skriveren",
        createdAt: new Date("2026-12-01"),
        movedFrom: null,
        pages: [a, b, c, d],
        clusters: [
          { kind: "title", label: "Loch Lomond", pages: [a, b] },
          { kind: "loose", label: null, pages: [c, d] },
        ],
        scanCutPages: 0,
      },
    ],
    ignored: [page("i")],
  }
}

const ids = (pages: StagingPage[]) => pages.map((p) => p.id)
const shown = (a: StagingArea) => ({
  suggested: a.suggestions.flatMap((s) => ids(s.pages)),
  sections: a.sections.map((s) => ids(s.pages)),
  clusters: a.sections.flatMap((s) => s.clusters.map((c) => ids(c.pages))),
  ignored: ids(a.ignored),
})

describe("staging patches", () => {
  it("placed pages leave, with the group and the pile they emptied", () => {
    expect(shown(withoutStagedPages(["a", "b", "s1", "i"])(area()))).toEqual({
      suggested: ["s2"],
      sections: [["c", "d"]],
      clusters: [["c", "d"]],
      ignored: [],
    })
    expect(withoutStagedPages(["a", "b", "c", "d"])(area()).sections).toEqual([])
  })

  it("ignored pages lie at the bottom, and come back among the loose sheets", () => {
    const ignored = ignoreStagedPages(["a", "s1"], true)(area())
    expect(shown(ignored)).toMatchObject({ suggested: ["s2"], sections: [["b", "c", "d"]] })
    expect([...shown(ignored).ignored].sort()).toEqual(["a", "i", "s1"])
    expect(shown(ignoreStagedPages(["a"], false)(ignored))).toMatchObject({
      sections: [["b", "c", "d", "a"]],
      ignored: expect.not.arrayContaining(["a"]),
    })
  })

  it("marks pages for a new scan, and ignoring takes the mark off", () => {
    const marked = rescanStagedPages(["a", "s1"], true)(area())
    expect(marked.sections[0].pages.filter((p) => p.rescanRequested).map((p) => p.id)).toEqual(["a"])
    expect(marked.suggestions[0].pages[0].rescanRequested).toBe(true)
    const ignored = ignoreStagedPages(["a"], true)(marked).ignored.find((p) => p.id === "a")
    expect(ignored?.rescanRequested).toBe(false)
  })

  it("a no to a suggestion puts the pages back in their pile, when it is on show", () => {
    const next = withoutSuggestion(["s1", "s2"], ["loch"])(area())
    expect(shown(next)).toMatchObject({ suggested: [], sections: [["a", "b", "c", "d", "s1"]] })
    // Another set's suggestion stays.
    expect(shown(withoutSuggestion(["s1"], ["other"])(area())).suggested).toEqual(["s1", "s2"])
  })

  it("takes what was ignored in the lightbox", () => {
    const patch = lightboxPatch({ kind: "verdicts", verdicts: [["a", "ignored"], ["i", null]] })
    const next = applyPatches(area(), patch ? [patch] : [])
    expect(shown(next)).toMatchObject({ sections: [["b", "c", "d", "i"]], ignored: ["a"] })
    expect(lightboxPatch({ kind: "version", keep: "a", demote: "b" })).toBeUndefined()
  })
})
