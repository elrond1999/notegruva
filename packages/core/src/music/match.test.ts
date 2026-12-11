import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { parseBarFacts, type BarFacts, type PageBarFacts } from "./bar-facts.js"
import { barScore, musicFeatures, musicMatch, musicPile, type MusicFeatures } from "./match.js"

/** Invented tunes, their bar facts as `apps/omr/bar_facts.py` reads them,
 *  and the score the study's Python gives each pair. */
const fixture = JSON.parse(readFileSync(new URL("./fixtures/made-up-tunes.json", import.meta.url), "utf8")) as {
  pages: Record<string, unknown>
  scores: Record<string, number>
}

function tunes(): Map<string, MusicFeatures> {
  return new Map(
    Object.entries(fixture.pages).map(([name, raw]) => {
      const facts = parseBarFacts(raw)
      if (facts === null) throw new Error(`fixture page ${name} is not bar facts`)
      return [name, musicFeatures(facts)]
    }),
  )
}

const bar = (over: Partial<BarFacts>): BarFacts => ({
  rhythm: "n1 n1 n1 n1",
  rest: false,
  onsets: [0, 12, 24, 36],
  beats: [0, 2, 4, 5],
  dynamics: [],
  inMultiRest: false,
  newSystem: false,
  key: 0,
  ...over,
})
const page = (bars: BarFacts[]): PageBarFacts => ({ version: 1, bars })
const restBar = bar({ rhythm: "R", rest: true, onsets: [], beats: [] })

/** A line of `n` bars with rhythms and notes that never repeat the same way. */
function line(n: number, seed: number, shift = 0): BarFacts[] {
  const rhythms = [
    { rhythm: "n1 n1 n1 n1", onsets: [0, 12, 24, 36] },
    { rhythm: "n2 n1 n1", onsets: [0, 24, 36] },
    { rhythm: "n1 n1/2 n1/2 n2", onsets: [0, 12, 18, 24] },
    { rhythm: "n3/2 n1/2 n2", onsets: [0, 18, 24] },
    { rhythm: "n1/2 n1/2 n1 n1/2 n1/2 n1", onsets: [0, 6, 12, 24, 30, 36] },
    { rhythm: "n3 n1", onsets: [0, 36] },
  ]
  return Array.from({ length: n }, (_, i) => {
    const pick = rhythms[(i * 7 + seed * 3 + ((i * i) % 5)) % rhythms.length]
    const root = (i * 5 + seed * 2) % 12
    return bar({ ...pick, beats: [0, 4, 7, 4].map((step) => (root + step + shift) % 12), dynamics: i % 6 === seed % 6 ? ["f"] : [] })
  })
}

describe("barScore", () => {
  it("scores the invented tunes as the study's Python does", () => {
    const pages = tunes()
    const pile = musicPile([...pages.values()])
    for (const [pair, want] of Object.entries(fixture.scores)) {
      const [a, b] = pair.split(" ").map((name) => pages.get(name)!)
      expect(barScore(a, b, pile), pair).toBeCloseTo(want, 5)
    }
  })

  it("tells a second voice of the same tune from another tune", () => {
    const pages = tunes()
    const pile = musicPile([...pages.values()])
    const together = barScore(pages.get("tune-a")!, pages.get("tune-b")!, pile)
    const apart = barScore(pages.get("tune-a")!, pages.get("tune-c")!, pile)
    expect(together).toBeGreaterThan(30)
    expect(apart).toBeLessThan(8)
  })

  it("is the same in both directions", () => {
    const pages = tunes()
    const pile = musicPile([...pages.values()])
    const a = pages.get("tune-a")!
    const b = pages.get("tune-b")!
    expect(barScore(a, b, pile)).toBeCloseTo(barScore(b, a, pile), 9)
  })

  it("finds the same bars when one page starts later", () => {
    const whole = line(24, 1)
    const a = musicFeatures(page(whole))
    const late = musicFeatures(page(whole.slice(8)))
    const other = musicFeatures(page(line(24, 4, 3)))
    const pile = musicPile([a, late, other])
    expect(barScore(a, late, pile)).toBeGreaterThan(30)
    expect(barScore(a, late, pile)).toBeGreaterThan(barScore(a, other, pile) + 10)
  })

  it("skips a bar one page has and the other lacks", () => {
    const whole = line(24, 2)
    const a = musicFeatures(page(whole))
    const gap = musicFeatures(page([...whole.slice(0, 10), ...whole.slice(11)]))
    const cut = musicFeatures(page(whole.slice(0, 10)))
    const pile = musicPile([a, gap, cut])
    // The bars after the skipped one still count: more than the first ten alone.
    expect(barScore(a, gap, pile)).toBeGreaterThan(barScore(a, cut, pile) + 5)
  })

  it("gets nothing from bars of rest", () => {
    const rests = musicFeatures(page(Array.from({ length: 12 }, () => restBar)))
    const pile = musicPile([rests])
    expect(barScore(rests, rests, pile)).toBe(0)
  })

  it("scores a page with no bars as 0", () => {
    const empty = musicFeatures(page([]))
    const full = musicFeatures(page(line(8, 1)))
    const pile = musicPile([empty, full])
    expect(barScore(empty, full, pile)).toBe(0)
    expect(barScore(full, empty, pile)).toBe(0)
  })

  it("counts a rhythm every page is full of for less than a rare one", () => {
    const common = Array.from({ length: 12 }, (_, i) => bar({ beats: [i % 12, (i + 4) % 12, (i + 7) % 12, i % 12] }))
    const rare = line(12, 3)
    const filler = musicFeatures(page(Array.from({ length: 40 }, () => bar({}))))
    const pile = musicPile([filler, musicFeatures(page(rare))])
    const commonScore = barScore(musicFeatures(page(common)), musicFeatures(page(common)), pile)
    const rareScore = barScore(musicFeatures(page(rare)), musicFeatures(page(rare)), pile)
    expect(rareScore).toBeGreaterThan(commonScore)
  })

  it("counts a dynamic mark once a bar", () => {
    const once = musicFeatures(page([bar({ dynamics: ["f"] }), ...line(6, 1)]))
    const twice = musicFeatures(page([bar({ dynamics: ["f", "f"] }), ...line(6, 1)]))
    const pile = musicPile([once])
    expect(barScore(twice, once, pile)).toBeCloseTo(barScore(once, once, pile), 9)
  })
})

describe("musicMatch", () => {
  const pages = tunes()
  const pile = musicPile([...pages.values()])
  const a = pages.get("tune-a")!
  const b = pages.get("tune-b")!
  const c = pages.get("tune-c")!
  const d = pages.get("tune-d")!

  it("is the mean of the two best reference pages", () => {
    const scores = [barScore(a, b, pile), barScore(a, c, pile), barScore(a, d, pile)].sort((x, y) => y - x)
    expect(musicMatch(a, [d, b, c], pile)).toBeCloseTo((scores[0] + scores[1]) / 2, 9)
  })

  it("is the one score with one reference page", () => {
    expect(musicMatch(a, [b], pile)).toBeCloseTo(barScore(a, b, pile), 9)
  })

  it("is null with no reference page", () => {
    expect(musicMatch(a, [], pile)).toBeNull()
  })
})

describe("parseBarFacts", () => {
  const good = { version: 1, bars: [bar({}), restBar] }

  it("takes bar facts as the service writes them", () => {
    expect(parseBarFacts(good)).toEqual(good)
    expect(parseBarFacts(JSON.parse(JSON.stringify(good)))).toEqual(good)
  })

  it("takes a page with no bars", () => {
    expect(parseBarFacts({ version: 1, bars: [] })).toEqual({ version: 1, bars: [] })
  })

  it.each([
    ["not an object", "bars"],
    ["another version", { version: 2, bars: [] }],
    ["bars that are no list", { version: 1, bars: {} }],
    ["a bar with no rhythm", { version: 1, bars: [{ ...bar({}), rhythm: "" }] }],
    ["an attack position off the grid", { version: 1, bars: [bar({ onsets: [96] })] }],
    ["a pitch class above 11", { version: 1, bars: [bar({ beats: [12] })] }],
    ["a key of eight flats", { version: 1, bars: [bar({ key: -8 })] }],
    ["a mark that is no text", { version: 1, bars: [{ ...bar({}), dynamics: [1] }] }],
    ["a missing field", { version: 1, bars: [{ rhythm: "R", rest: true }] }],
  ])("refuses %s", (_name, value) => {
    expect(parseBarFacts(value)).toBeNull()
  })

  it("keeps nothing but the known fields", () => {
    const parsed = parseBarFacts({ version: 1, bars: [{ ...bar({}), notes: "c d e" }], title: "x" })
    expect(parsed).toEqual({ version: 1, bars: [bar({})] })
  })
})
