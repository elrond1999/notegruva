import { describe, expect, it } from "vitest"
import type { GatherAnswer, GatherLine } from "@/lib/text-gather-types"
import {
  chosenCount,
  gatheredText,
  gatherQuestion,
  loadedAnswer,
  outsideText,
  refusalText,
  setRequest,
  stagingRequest,
  tappedLine,
  togglePick,
} from "./text-gather-model"

const answer = (over: Partial<GatherAnswer> = {}): GatherAnswer => ({
  verdict: "ok",
  songs: 2,
  otherSets: 2,
  own: 3,
  unsorted: { count: 22, key: "u" },
  sets: [
    { id: "polar", title: "Polar Express", count: 8, key: "p", blocked: null, pages: [{ id: "a", version: 1 }] },
    { id: "mambo", title: "Mambo", count: 4, key: "m", blocked: "approved", pages: [] },
  ],
  ...over,
})

describe("tappedLine", () => {
  const title = { left: 0.3, top: 0.05, width: 0.4, height: 0.04 }
  const credit = { left: 0.7, top: 0.1, width: 0.2, height: 0.01 }
  const edge = { left: 0, top: 0.3, width: 0.06, height: 0.4 }
  const boxes = [title, credit, edge]

  it("takes the line under the tap", () => {
    expect(tappedLine(boxes, { x: 0.5, y: 0.07 }, 0.7)).toBe(0)
    expect(tappedLine(boxes, { x: 0.03, y: 0.5 }, 0.7)).toBe(2)
  })

  it("reaches half a line's height, and no further", () => {
    expect(tappedLine(boxes, { x: 0.8, y: 0.114 }, 0.7)).toBe(1)
    expect(tappedLine(boxes, { x: 0.8, y: 0.12 }, 0.7)).toBeNull()
    expect(tappedLine(boxes, { x: 0.5, y: 0.5 }, 0.7)).toBeNull()
  })

  it("reaches further for a finger", () => {
    expect(tappedLine(boxes, { x: 0.8, y: 0.12 }, 0.7, 0.015)).toBe(1)
  })

  it("takes the smaller of two lines that overlap", () => {
    expect(tappedLine([{ left: 0, top: 0, width: 1, height: 0.2 }, title], { x: 0.5, y: 0.07 }, 0.7)).toBe(1)
  })
})

describe("picking", () => {
  it("lets a picked line go on the second tap", () => {
    const picked = togglePick([], 4, "Mambo")
    expect(picked).toEqual([{ line: 4, text: "Mambo" }])
    expect(togglePick(picked, 4, "Mambo")).toEqual([])
  })

  it("uses the loaded answer only for one line with its text as read", () => {
    const lines: GatherLine[] = [{ text: "Mambo", box: { left: 0, top: 0, width: 1, height: 1 }, answer: answer() }]
    expect(loadedAnswer([{ line: 0, text: "Mambo" }], lines)).toBe(lines[0].answer)
    expect(loadedAnswer([{ line: 0, text: "Mamb" }], lines)).toBeNull()
    expect(loadedAnswer([{ line: 0, text: "Mambo" }, { line: 1, text: "x" }], lines)).toBeNull()
  })
})

describe("requests", () => {
  it("takes the ticked sets, never one that gives no pages", () => {
    const choice = { unsorted: true, sets: new Set(["polar", "mambo"]) }
    expect(chosenCount(answer(), choice)).toBe(30)
    expect(setRequest("here", "page", ["Mambo"], answer(), choice)).toEqual({
      fileId: "page",
      texts: ["Mambo"],
      into: "here",
      unsortedKey: "u",
      sets: [{ id: "polar", key: "p" }],
      confirmed: false,
    })
  })

  it("leaves the unsorted pages when they are not ticked", () => {
    expect(setRequest("here", "page", ["x"], answer(), { unsorted: false, sets: new Set() }).unsortedKey).toBeNull()
  })

  it("names the pages that go into a set from the staging area by that set's key", () => {
    expect(stagingRequest("page", ["x"], answer(), answer().sets[0])).toMatchObject({ into: "polar", unsortedKey: "p" })
    expect(stagingRequest("page", ["x"], answer(), null)).toMatchObject({ into: null, unsortedKey: "u" })
  })
})

describe("texts", () => {
  it("asks with the number and where the pages come from", () => {
    const choice = { unsorted: true, sets: new Set(["polar"]) }
    expect(gatherQuestion(answer(), setRequest("here", "page", ["x"], answer(), choice), true)).toEqual({
      pages: 30,
      from: "22 usorterte og 8 fra «Polar Express»",
      sets: [answer().sets[0]],
    })
    const into = stagingRequest("page", ["x"], answer(), answer().sets[0])
    expect(gatherQuestion(answer(), into, false)).toEqual({ pages: 8, from: "8 usorterte", sets: [] })
  })

  it("says why a text gathers nothing", () => {
    expect(refusalText(answer(), ["Mambo"])).toBeNull()
    expect(refusalText(answer({ verdict: "weak" }), ["Trumpet 1"])).toContain("«Trumpet 1» sier ikke")
    expect(refusalText(answer({ verdict: "common", songs: 43, otherSets: 43 }), ["x"])).toContain("43 andre notesett")
    expect(refusalText(answer({ verdict: "common", songs: 5, otherSets: 2 }), ["x"])).toContain("5 andre sanger")
  })

  it("counts the pages outside the set", () => {
    expect(outsideText(answer(), ["x"])).toBe("34 sider utenfor dette notesettet")
    expect(outsideText(answer({ unsorted: { count: 0, key: "" }, sets: [] }), ["x"])).toContain("Ingen andre sider")
  })

  it("says what came and from where", () => {
    expect(gatheredText({ moved: 14, unsorted: 9, from: [{ title: "Polar Express", count: 5 }] })).toBe(
      "14 sider hentet hit: 9 usorterte og 5 fra «Polar Express».",
    )
  })
})
