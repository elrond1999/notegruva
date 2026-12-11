import { describe, expect, it } from "vitest"
import type { BarFacts } from "./bar-facts.js"
import { musicFeatures, musicPile } from "./match.js"
import {
  MUSIC_CLOSE,
  MUSIC_PLACE,
  MUSIC_SUGGEST,
  judgeMusic,
  namedPages,
  pagesToRead,
  planMusicPass,
  scoreMusicPlan,
  suggestedSets,
  type MusicPage,
} from "./pass.js"

const p = (id: string, staffWidth: number | null, printedPage?: number): MusicPage => ({ id, staffWidth, printedPage })

describe("planMusicPass", () => {
  it("takes a set whose named page has the same staff width", () => {
    const plan = planMusicPass([p("u", 0.8)], [{ id: "A", namedPages: [p("a1", 0.803)] }])
    expect(plan).toEqual([{ pageId: "u", candidates: [{ setId: "A", referenceIds: ["a1"] }] }])
  })

  it("leaves out a set with no named page within 1%", () => {
    const plan = planMusicPass(
      [p("u", 0.8)],
      [
        { id: "A", namedPages: [p("a1", 0.82), p("a2", 0.78)] },
        { id: "B", namedPages: [p("b1", 0.8)] },
      ],
    )
    expect(plan[0].candidates.map((c) => c.setId)).toEqual(["B"])
  })

  it("measures 1% as a ratio, the same both ways", () => {
    const up = planMusicPass([p("u", 0.8)], [{ id: "A", namedPages: [p("a1", 0.8 * Math.exp(0.0099))] }])
    const down = planMusicPass([p("u", 0.8)], [{ id: "A", namedPages: [p("a1", 0.8 * Math.exp(-0.0099))] }])
    const over = planMusicPass([p("u", 0.8)], [{ id: "A", namedPages: [p("a1", 0.8 * Math.exp(0.0101))] }])
    expect(up).toHaveLength(1)
    expect(down).toHaveLength(1)
    expect(over).toEqual([])
  })

  it("leaves out a page with no staff width, and a page with no candidate", () => {
    const sets = [{ id: "A", namedPages: [p("a1", 0.8)] }]
    expect(planMusicPass([p("u", null), p("v", 0.5), p("w", 0)], sets)).toEqual([])
  })

  it("reads at most three pages of a set: the same printed page number first, then the nearest staff width", () => {
    const set = {
      id: "A",
      namedPages: [p("far", 0.9, 1), p("near", 0.8001, 1), p("same-page", 0.806, 2), p("nearer", 0.8002, 3), p("none", null, 2), p("mid", 0.803, 4)],
    }
    const plan = planMusicPass([p("u", 0.8, 2)], [set])
    expect(plan[0].candidates[0].referenceIds).toEqual(["same-page", "near", "nearer"])
  })

  it("keeps a reference page outside 1% when another page made the set a candidate", () => {
    const plan = planMusicPass([p("u", 0.8)], [{ id: "A", namedPages: [p("a1", 0.8), p("a2", 0.85)] }])
    expect(plan[0].candidates[0].referenceIds).toEqual(["a1", "a2"])
  })

  it("never uses a page as its own reference", () => {
    expect(planMusicPass([p("u", 0.8)], [{ id: "A", namedPages: [p("u", 0.8)] }])).toEqual([])
  })

  it("lists each page to read once", () => {
    const sets = [
      { id: "A", namedPages: [p("a1", 0.8)] },
      { id: "B", namedPages: [p("b1", 0.801)] },
    ]
    const plan = planMusicPass([p("u", 0.8), p("v", 0.8)], sets)
    expect(pagesToRead(plan).sort()).toEqual(["a1", "b1", "u", "v"])
  })
})

describe("judgeMusic", () => {
  it("says nothing under the level for a suggestion", () => {
    expect(judgeMusic([])).toBeNull()
    expect(judgeMusic([{ setId: "A", score: MUSIC_SUGGEST - 0.1 }])).toBeNull()
  })

  it("is a suggestion from 8", () => {
    expect(judgeMusic([{ setId: "A", score: MUSIC_SUGGEST }])).toEqual({ setId: "A", score: 8, nextSetId: null, nextScore: null, clear: false })
  })

  it("is clear at 30 with no other set", () => {
    expect(judgeMusic([{ setId: "A", score: MUSIC_PLACE.score }])?.clear).toBe(true)
    expect(judgeMusic([{ setId: "A", score: MUSIC_PLACE.score - 0.1 }])?.clear).toBe(false)
  })

  it("is clear only 10 ahead of the next set", () => {
    const ahead = judgeMusic([
      { setId: "B", score: 25 },
      { setId: "A", score: 35 },
    ])
    expect(ahead).toEqual({ setId: "A", score: 35, nextSetId: "B", nextScore: 25, clear: true })
    const close = judgeMusic([
      { setId: "A", score: 60 },
      { setId: "B", score: 50.5 },
    ])
    expect(close?.clear).toBe(false)
  })

  it("keeps the next set even when it scores under 8", () => {
    const verdict = judgeMusic([
      { setId: "A", score: 12 },
      { setId: "B", score: 3 },
      { setId: "C", score: 1 },
    ])
    expect(verdict).toMatchObject({ setId: "A", nextSetId: "B", nextScore: 3, clear: false })
  })

  it("breaks a tie the same way every time", () => {
    const one = judgeMusic([
      { setId: "B", score: 12 },
      { setId: "A", score: 12 },
    ])
    expect(one?.setId).toBe("A")
  })
})

describe("suggestedSets", () => {
  it("names both sets when the next one is within 5", () => {
    expect(suggestedSets({ setId: "A", score: 20, nextSetId: "B", nextScore: 20 - MUSIC_CLOSE })).toEqual(["A", "B"])
  })

  it("names the best set alone when the next one is further behind, or there is none", () => {
    expect(suggestedSets({ setId: "A", score: 20, nextSetId: "B", nextScore: 14.9 })).toEqual(["A"])
    expect(suggestedSets({ setId: "A", score: 20, nextSetId: null, nextScore: null })).toEqual(["A"])
  })
})

describe("namedPages", () => {
  const page = (id: string, title: string, fingerprints: string[] = [], runningTitles: string[] = []) => ({ id, title, fingerprints, runningTitles })

  it("takes a page whose own title is the set's", () => {
    expect(namedPages([page("a", "Celtic Ritual"), page("b", "Flute 2")], ["Celtic Ritual"])).toEqual(["a"])
  })

  it("takes a page whose running title is the set's", () => {
    expect(namedPages([page("a", "", [], ["Celtic Ritual"]), page("b", "")], ["Celtic Ritual"])).toEqual(["a"])
  })

  it("does not take a running title with another number", () => {
    expect(namedPages([page("a", "", [], ["Symphony No. 5"])], ["Symphony No. 3"])).toEqual([])
  })

  it("takes a page that carries the catalog number of a titled page", () => {
    const pages = [page("a", "Celtic Ritual", ["cat:BDM00030"]), page("b", "", ["cat:BDM00030"]), page("c", "", ["cat:XYZ1"])]
    expect(namedPages(pages, ["Celtic Ritual"])).toEqual(["a", "b"])
  })

  it("does not take two pages that only share a number with each other", () => {
    const pages = [page("a", "", ["cat:XYZ1"]), page("b", "", ["cat:XYZ1"])]
    expect(namedPages(pages, ["Celtic Ritual"])).toEqual([])
  })

  it("matches either of the set's titles, and none when the set has no title", () => {
    expect(namedPages([page("a", "Celtic Ritual")], [null, "celtic ritual"])).toEqual(["a"])
    expect(namedPages([page("a", "Celtic Ritual")], [null])).toEqual([])
  })
})

describe("scoreMusicPlan", () => {
  const bar = (i: number, shift: number): BarFacts => {
    const shapes = [
      { rhythm: "n1 n1 n1 n1", onsets: [0, 12, 24, 36] },
      { rhythm: "n2 n1 n1", onsets: [0, 24, 36] },
      { rhythm: "n1 n1/2 n1/2 n2", onsets: [0, 12, 18, 24] },
      { rhythm: "n3/2 n1/2 n2", onsets: [0, 18, 24] },
      { rhythm: "n3 n1", onsets: [0, 36] },
    ]
    const root = (i * 5 + shift) % 12
    return {
      ...shapes[(i * 3 + shift + ((i * i) % 4)) % shapes.length],
      rest: false,
      beats: [root, (root + 4) % 12, (root + 7) % 12, root],
      dynamics: i % 5 === 0 ? ["f"] : [],
      inMultiRest: false,
      newSystem: i % 4 === 0,
      key: 0,
    }
  }
  const tune = (shift: number) => musicFeatures({ version: 1, bars: Array.from({ length: 24 }, (_, i) => bar(i, shift)) })
  const features = new Map([
    ["u", tune(0)],
    ["a1", tune(0)],
    ["a2", tune(0)],
    ["b1", tune(7)],
  ])
  const pile = musicPile([...features.values()])
  const entry = {
    pageId: "u",
    candidates: [
      { setId: "A", referenceIds: ["a1", "a2", "a-unread"] },
      { setId: "B", referenceIds: ["b1"] },
      { setId: "C", referenceIds: ["c-unread"] },
    ],
  }

  it("scores each set from the reference pages that were read", () => {
    const scores = scoreMusicPlan(entry, features, pile)
    expect(scores.map((s) => s.setId)).toEqual(["A", "B"])
    expect(judgeMusic(scores)).toMatchObject({ setId: "A", nextSetId: "B", clear: true })
  })

  it("gives no score to a page that was not read", () => {
    expect(scoreMusicPlan({ ...entry, pageId: "unread" }, features, pile)).toEqual([])
  })
})
