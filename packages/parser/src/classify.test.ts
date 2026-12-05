import { describe, it, expect } from "vitest"
import { classifyPage } from "./classify.js"
import { NO_SCORE_LAYOUT, type ScoreLayout } from "./score.js"
import type { Credits, InstrumentEntry } from "./types.js"

const emptyCredits: Credits = {
  composers: [],
  lyricists: [],
  arrangers: [],
  recordingArtists: [],
}

function inst(name: string, part = 1): InstrumentEntry {
  return { name, key: "", voice: part, raw: `${name} ${part}` }
}

describe("classifyPage", () => {
  it("returns 'instrument' for a single-instrument page", () => {
    expect(classifyPage("Title", emptyCredits, [inst("trumpet")], "Title\nTrumpet 1")).toBe(
      "instrument",
    )
  })

  it("returns 'score' for a page with 3+ distinct instruments", () => {
    const instruments = [inst("trumpet"), inst("trombone"), inst("flute")]
    expect(classifyPage("Title", emptyCredits, instruments, "")).toBe("overview")
  })

  it("returns 'score' for a page with score keyword and at least 1 instrument", () => {
    expect(
      classifyPage("Title", emptyCredits, [inst("trumpet")], "Full Score\nTrumpet 1"),
    ).toBe("overview")
  })

  it("does not return 'score' for keyword alone without instruments", () => {
    expect(classifyPage("Full Score", emptyCredits, [], "Full Score")).toBe("cover")
  })

  it("returns 'cover' for title + credits but no instruments", () => {
    const credits: Credits = {
      ...emptyCredits,
      arrangers: ["Someone"],
    }
    expect(classifyPage("Title", credits, [], "Title\narr. Someone")).toBe("cover")
  })

  it("returns 'cover' for title only, no instruments", () => {
    expect(classifyPage("Title", emptyCredits, [], "Title")).toBe("cover")
  })

  describe("score or instrument list", () => {
    const names = [inst("trumpet"), inst("trombone"), inst("flute")]
    const layout = (over: Partial<ScoreLayout>): ScoreLayout => ({ ...NO_SCORE_LAYOUT, ...over })

    it("files a page whose names are staff labels as a score", () => {
      expect(classifyPage("", emptyCredits, names, "", layout({ staffLabels: true }))).toBe("score")
    })

    it("files a page that prints a score heading as a score", () => {
      expect(classifyPage("", emptyCredits, [inst("trumpet")], "Full Score", layout({ scoreHeading: true }))).toBe("score")
    })

    it("files an instrument list as an overview, even with a score heading", () => {
      expect(
        classifyPage("", emptyCredits, names, "", layout({ instrumentList: true, scoreHeading: true, staffLabels: true })),
      ).toBe("overview")
    })

    it("keeps a page with many names and no layout signal an overview", () => {
      expect(classifyPage("", emptyCredits, names, "", layout({}))).toBe("overview")
    })

    it("never makes a part page a score", () => {
      expect(classifyPage("", emptyCredits, [inst("trumpet")], "Trumpet 1", layout({ staffLabels: true }))).toBe("instrument")
    })
  })

  it("returns null for empty input", () => {
    expect(classifyPage("", emptyCredits, [], "")).toBeNull()
  })

  it("returns 'score' for Partitur keyword with instruments", () => {
    expect(
      classifyPage("Marsjen", emptyCredits, [inst("trumpet")], "Partitur\nMarsjen\nTrumpet 1"),
    ).toBe("overview")
  })

  it("returns 'instrument' for a percussion part listing its equipment (3+ percussion-family names)", () => {
    // "Percussion I: Snare Drum / Bass Drum / Finger Cymbals" is one part's
    // equipment list, not an instrumentation overview (A Christmas Suite).
    const instruments = [
      inst("percussion"),
      inst("snare drum"),
      inst("bass drum"),
      inst("cymbals"),
    ]
    expect(
      classifyPage("Title", emptyCredits, instruments, "Percussion I:\nSnare Drum\nBass Drum\nFinger Cymbals"),
    ).toBe("instrument")
  })

  it("still returns 'overview' when 3+ names span beyond the percussion group", () => {
    const instruments = [inst("percussion"), inst("snare drum"), inst("flute")]
    expect(classifyPage("Title", emptyCredits, instruments, "")).toBe("overview")
  })

  it("returns 'instrument' for 2 instruments (same name, different parts)", () => {
    // Two parts of the same instrument → 1 distinct name → instrument page
    const instruments = [inst("trombone", 1), inst("trombone", 2)]
    expect(classifyPage("Title", emptyCredits, instruments, "")).toBe("instrument")
  })

  it("returns 'score' for 2 distinct instruments + score keyword", () => {
    const instruments = [inst("trumpet"), inst("trombone")]
    expect(classifyPage("Title", emptyCredits, instruments, "Conductor Score\nStuff")).toBe(
      "overview",
    )
  })
})
