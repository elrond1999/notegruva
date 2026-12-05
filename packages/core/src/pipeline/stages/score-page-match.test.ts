import { describe, it, expect } from "vitest"
import { matchScorePages, readScorePage, SCORE_MIN_MUSIC_BOXES } from "./score-page-match.js"
import { boxesOf, loadScoreScans, type ScoreScanName } from "./fixtures/score-page-scans.js"

const scans = loadScoreScans()
// Real pages, see fixtures/score-page-scans.ts.
const page = (name: ScoreScanName) => readScorePage(boxesOf(scans[name]))

describe("readScorePage", () => {
  it("keeps the staff labels out of the music", () => {
    const p4 = page("homeForChristmasP4")
    const music = p4.music.map((b) => b.key)
    expect(p4.boxes.map((b) => b.key)).toContain("tbn 1")
    expect(music).not.toContain("tbn 1")
    expect(music).toContain("brushes soft beat")
  })
})

describe("matchScorePages", () => {
  it("matches two scans of one page well above chance", () => {
    expect(matchScorePages(page("homeForChristmasP2"), page("homeForChristmasP2Rescan"))).toBeGreaterThan(0.28)
    expect(matchScorePages(page("homeForChristmasP4"), page("homeForChristmasP4Rescan"))).toBeGreaterThan(0.4)
  })

  it("does not match two pages of one score", () => {
    expect(matchScorePages(page("homeForChristmasP4"), page("homeForChristmasP7"))).toBeLessThan(0.2)
    expect(matchScorePages(page("homeForChristmasP2"), page("homeForChristmasP4Rescan"))).toBeLessThan(0.2)
  })

  it("matches the same both ways", () => {
    const a = page("homeForChristmasP4")
    const b = page("homeForChristmasP4Rescan")
    expect(matchScorePages(a, b)).toBe(matchScorePages(b, a))
  })

  it("says nothing about a page with too little music read", () => {
    const sparse = readScorePage(boxesOf(scans.homeForChristmasP4).filter((_, i) => i < 14))
    expect(sparse.music.length).toBeLessThan(SCORE_MIN_MUSIC_BOXES)
    expect(matchScorePages(sparse, page("homeForChristmasP4Rescan"))).toBeUndefined()
  })

  it("says nothing about two pages it cannot line up", () => {
    // The same page with every line read differently: no text in common.
    const garbled = readScorePage(boxesOf(scans.homeForChristmasP4).map((b) => ({ ...b, text: `${b.text}x` })))
    expect(matchScorePages(garbled, page("homeForChristmasP4Rescan"))).toBeUndefined()
  })

  it("is fooled by two pages of a repeated section, which the stage's image guard keeps apart", () => {
    // Why the stage only asks this within SCORE_DHASH_MAX bits: these two
    // pages are 20 bits apart.
    expect(matchScorePages(page("mamboP20"), page("mamboP21"))).toBeGreaterThan(0.24)
  })
})
