import { describe, expect, it } from "vitest"
import type { PageEntry } from "@/app/_components/types"
import { applySaves, emptySaves, startSave } from "./background-saves"
import {
  assignVoice,
  markRescanPages,
  removeExpectedVoice,
  setCover,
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

  it("patches stack in the order they were made", () => {
    let state = emptySaves<SetView>()
    state = startSave(state, "", setCover("a")).state
    state = startSave(state, "", withoutPages(["a"])).state
    state = startSave(state, "", setCover("c")).state
    const shown = applySaves(view(), state.saves)
    expect(shown.coverFileId).toBe("c")
    expect(shown.pages.map((p) => p.id)).toEqual(["c"])
  })
})
