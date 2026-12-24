import { describe, expect, it } from "vitest"
import type { BarFacts } from "./bar-facts.js"
import { musicFeatures, musicPile } from "./match.js"
import {
  MUSIC_CLOSE,
  MUSIC_PLACE,
  MUSIC_SUGGEST,
  MUSIC_SUGGEST_OTHER,
  judgeMusic,
  namedPages,
  otherSetReads,
  pagesToRead,
  pagesToScore,
  pairKey,
  planMusicPass,
  scoreMusicPlan,
  sharedMusic,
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

  it("scores another set by its reference pages too, each page once, and reads none of them for the plan", () => {
    const set = { id: "O", kind: "other" as const, namedPages: [p("n1", null, 1)], referencePages: [p("n1", null, 1), p("r2", null, 2)] }
    const plan = planMusicPass([p("u", null, 2)], [set])
    expect(plan[0].candidates).toEqual([{ setId: "O", kind: "other", referenceIds: ["r2", "n1"], samePage: 1 }])
    expect(pagesToRead(plan)).toEqual(["u"])
    expect(pagesToScore(plan)).toEqual(["u", "r2", "n1"])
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

describe("planMusicPass with other sets and pages in a set", () => {
  it("takes another set without staff width, the same printed page first, for a page with no width too", () => {
    const other = { id: "O", kind: "other" as const, namedPages: [p("o1", 0.5, 1), p("o2", 0.9, 2), p("o3", null, 2)] }
    const plan = planMusicPass([p("u", null, 2)], [other])
    expect(plan).toEqual([{ pageId: "u", candidates: [{ setId: "O", kind: "other", referenceIds: ["o2", "o3", "o1"], samePage: 2 }] }])
    expect(pagesToRead(plan)).toEqual(["u"])
    expect(pagesToScore(plan).sort()).toEqual(["o1", "o2", "o3", "u"])
  })

  it("keeps the page's own set as a candidate whatever its staff width, and needs another set beside it", () => {
    const own = { id: "OWN", namedPages: [p("n1", 0.6)] }
    const near = { id: "A", namedPages: [p("a1", 0.8)] }
    const page = { ...p("u", 0.8), inSetId: "OWN" }
    expect(planMusicPass([page], [own, near])).toEqual([
      {
        pageId: "u",
        inSetId: "OWN",
        candidates: [
          { setId: "OWN", referenceIds: ["n1"] },
          { setId: "A", referenceIds: ["a1"] },
        ],
      },
    ])
    expect(planMusicPass([page], [own])).toEqual([])
  })

  it("leaves out a set whose arranger the page contradicts: another arrangement of the same tune", () => {
    const sets = [
      { id: "A", arrangers: ["Kari Holm"], namedPages: [p("a1", 0.8)] },
      { id: "B", arrangers: ["Berg"], namedPages: [p("b1", 0.8)] },
      { id: "C", namedPages: [p("c1", 0.8)] },
    ]
    const plan = planMusicPass([{ ...p("u", 0.8), arrangers: ["J. Berg"] }], sets)
    expect(plan[0].candidates.map((c) => c.setId)).toEqual(["B", "C"])
  })

  it("reads up to three named pages of another set no pass has read enough of, first pages first", () => {
    const sets = [
      { id: "O", kind: "other" as const, namedPages: [p("o3", null, 3), p("o1", null, 1), p("ox", null), p("o2", null, 2)] },
      { id: "R", kind: "other" as const, namedPages: [p("r1", null), p("r2", null), p("r3", null), p("r4", null)] },
      { id: "B", namedPages: [p("b1", 0.8)] },
    ]
    expect(otherSetReads(sets, new Set(["o2", "r1", "r2", "r3"]))).toEqual(["o1", "o3"])
  })
})

describe("judgeMusic", () => {
  it("says nothing under the level for a suggestion", () => {
    expect(judgeMusic([])).toBeNull()
    expect(judgeMusic([{ setId: "A", score: MUSIC_SUGGEST - 0.1 }])).toBeNull()
  })

  it("is a suggestion from 15", () => {
    expect(judgeMusic([{ setId: "A", score: MUSIC_SUGGEST }])).toEqual({ setId: "A", score: 15, nextSetId: null, nextScore: null, clear: false })
  })

  it("needs 20 for a suggestion of another set", () => {
    const kinds = new Map([["A", "other" as const]])
    expect(judgeMusic([{ setId: "A", score: MUSIC_SUGGEST_OTHER - 0.1 }], { kinds })).toBeNull()
    expect(judgeMusic([{ setId: "A", score: MUSIC_SUGGEST_OTHER }], { kinds })?.setId).toBe("A")
  })

  it("is clear at 25 with no other set", () => {
    expect(judgeMusic([{ setId: "A", score: MUSIC_PLACE.score }])?.clear).toBe(true)
    expect(judgeMusic([{ setId: "A", score: MUSIC_PLACE.score - 0.1 }])?.clear).toBe(false)
  })

  it("is clear only 15 ahead of the next set", () => {
    const ahead = judgeMusic([
      { setId: "B", score: 20 },
      { setId: "A", score: 35 },
    ])
    expect(ahead).toEqual({ setId: "A", score: 35, nextSetId: "B", nextScore: 20, clear: true })
    const close = judgeMusic([
      { setId: "A", score: 60 },
      { setId: "B", score: 45.5 },
    ])
    expect(close?.clear).toBe(false)
  })

  it("is never clear between two batch sets that share music", () => {
    const scores = [
      { setId: "A", score: 40 },
      { setId: "B", score: 5 },
    ]
    expect(judgeMusic(scores, { shared: new Set([pairKey("B", "A")]) })).toMatchObject({ setId: "A", clear: false })
    expect(judgeMusic(scores, { shared: new Set([pairKey("A", "C")]) })?.clear).toBe(true)
  })

  it("moves a page in a set by scan order only when another set is clearly ahead of its own", () => {
    const moved = judgeMusic(
      [
        { setId: "OWN", score: 9 },
        { setId: "A", score: 30 },
      ],
      { inSetId: "OWN" },
    )
    expect(moved).toEqual({ setId: "A", score: 30, nextSetId: "OWN", nextScore: 9, clear: true })
    const ownClose = judgeMusic(
      [
        { setId: "OWN", score: 20 },
        { setId: "A", score: 30 },
      ],
      { inSetId: "OWN" },
    )
    expect(ownClose).toBeNull()
  })

  it("gives a page in a set by scan order no suggestion, and never moves it to its own set", () => {
    expect(judgeMusic([{ setId: "A", score: 22 }], { inSetId: "OWN" })).toBeNull()
    expect(judgeMusic([{ setId: "OWN", score: 80 }], { inSetId: "OWN" })).toBeNull()
  })

  it("does not move a page out of a set that shares music with the better one", () => {
    const scores = [
      { setId: "OWN", score: 5 },
      { setId: "A", score: 40 },
    ]
    expect(judgeMusic(scores, { inSetId: "OWN", shared: new Set([pairKey("OWN", "A")]) })).toBeNull()
  })

  it("keeps the next set even when it scores under the level for a suggestion", () => {
    const verdict = judgeMusic([
      { setId: "A", score: 16 },
      { setId: "B", score: 3 },
      { setId: "C", score: 1 },
    ])
    expect(verdict).toMatchObject({ setId: "A", nextSetId: "B", nextScore: 3, clear: false })
  })

  it("breaks a tie the same way every time", () => {
    const one = judgeMusic([
      { setId: "B", score: 16 },
      { setId: "A", score: 16 },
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

  it("scores another set against its read pages that fit the page best, at most six", () => {
    const short = musicFeatures({ version: 1, bars: Array.from({ length: 6 }, (_, i) => bar(i, 3)) })
    const more = new Map([...features, ["o-short", short], ["o1", tune(0)]])
    const other = { pageId: "u", candidates: [{ setId: "O", kind: "other" as const, referenceIds: ["o-short", "o-unread", "o1"], samePage: 1 }] }
    const [score] = scoreMusicPlan(other, more, pile)
    expect(score.setId).toBe("O")
    expect(score.score).toBeGreaterThan(0)
  })

  it("finds batch sets that share music by their read reference pages", () => {
    const plan = [
      { pageId: "u", candidates: [{ setId: "A", referenceIds: ["a1"] }, { setId: "A2", referenceIds: ["a2"] }, { setId: "B", referenceIds: ["b1"] }] },
    ]
    const pairs = sharedMusic(plan, features, pile)
    expect(pairs.has(pairKey("A", "A2"))).toBe(true)
    expect(pairs.has(pairKey("A", "B"))).toBe(false)
  })
})
