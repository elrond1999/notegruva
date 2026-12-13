import { describe, it, expect } from "vitest"
import { parse, toPageFiling } from "./parse.js"
import { groupOverviewInstruments } from "./instruments.js"

describe("parse", () => {
  describe("happy path", () => {
    it("extracts all fields from typical layout", () => {
      const raw = `
        ON BROADWAY
        arr. Jerry Nowak
        Trumpet 2
      `
      const result = parse(raw)
      expect(result.title).toBe("ON BROADWAY")
      expect(result.credits.arrangers).toEqual(["Jerry Nowak"])
      expect(result.instruments).toEqual([{ name: "trumpet", key: "", voice: 2, raw: "Trumpet 2" }])
      expect(result.confidence.overall).toBe(1)
    })

    it("extracts rich metadata with composers and recording artists", () => {
      const raw = `
        ON BROADWAY
        words and music by Cynthia Weil, Mike Stoller and Jerry Leiber
        arr. Jerry Nowak
        as recorded by The Drifters
        Trumpet 2
      `
      const result = parse(raw)
      expect(result.title).toBe("ON BROADWAY")
      expect(result.credits.composers).toEqual(["Cynthia Weil", "Mike Stoller", "Jerry Leiber"])
      expect(result.credits.lyricists).toEqual(["Cynthia Weil", "Mike Stoller", "Jerry Leiber"])
      expect(result.credits.arrangers).toEqual(["Jerry Nowak"])
      expect(result.credits.recordingArtists).toEqual(["The Drifters"])
      expect(result.instruments[0]).toEqual({ name: "trumpet", key: "", voice: 2, raw: "Trumpet 2" })
    })
  })

  describe("arranger formats", () => {
    it("matches arr. format", () => {
      const result = parse("Title\narr. John Smith\nTrumpet 1")
      expect(result.credits.arrangers).toEqual(["John Smith"])
    })

    it("matches arr: format", () => {
      const result = parse("Title\narr: John Smith\nTrumpet 1")
      expect(result.credits.arrangers).toEqual(["John Smith"])
    })

    it("matches Arranged by format", () => {
      const result = parse("Title\nArranged by John Smith\nTrumpet 1")
      expect(result.credits.arrangers).toEqual(["John Smith"])
    })

    it("matches arranged by (lowercase)", () => {
      const result = parse("Title\narranged by Jane Doe\nFlute 1")
      expect(result.credits.arrangers).toEqual(["Jane Doe"])
    })

    it("matches arrangert av (Norwegian)", () => {
      const result = parse("Title\narrangert av Per Hansen\nTrompet 1")
      expect(result.credits.arrangers).toEqual(["Per Hansen"])
    })
  })

  describe("missing fields", () => {
    it("handles missing arranger", () => {
      const result = parse("ON BROADWAY\nTrumpet 1")
      expect(result.title).toBe("ON BROADWAY")
      expect(result.credits.arrangers).toEqual([])
      expect(result.instruments.length).toBe(1)
      expect(result.confidence.overall).toBeCloseTo(2 / 3)
    })

    it("handles missing instrument", () => {
      const result = parse("ON BROADWAY\narr. Jerry Nowak")
      expect(result.title).toBe("ON BROADWAY")
      expect(result.credits.arrangers).toEqual(["Jerry Nowak"])
      expect(result.instruments).toEqual([])
      expect(result.confidence.overall).toBeCloseTo(2 / 3)
    })

    it("handles missing title (all lines are short or matched)", () => {
      const result = parse("x\narr. Jerry Nowak\nTrumpet 1")
      expect(result.title).toBe("")
      expect(result.confidence.overall).toBeCloseTo(2 / 3)
    })
  })

  describe("instrument extraction", () => {
    it("extracts multi-word instrument with part", () => {
      const result = parse("Title\narr. Someone\nAlto Sax 2")
      expect(result.instruments[0]).toEqual({ name: "alto sax", key: "", voice: 2, raw: "Alto Sax 2" })
    })

    it("extracts Bass Drum", () => {
      const result = parse("Title\narr. Someone\nBass Drum")
      expect(result.instruments[0].name).toBe("bass drum")
    })

    it("extracts instrument from embedded text", () => {
      const result = parse("Title\narr. Someone\nPlay the trumpet here")
      expect(result.instruments[0].name).toBe("trumpet")
      expect(result.instruments[0].voice).toBe(1)
    })

    it("extracts part number from embedded instrument", () => {
      const result = parse("Title\narr. Someone\nPlay trumpet 2 here")
      expect(result.instruments[0].name).toBe("trumpet")
      expect(result.instruments[0].voice).toBe(2)
    })

    it("expands multi-part instruments", () => {
      const result = parse("Title\narr. Someone\nTrombone 1, 2")
      expect(result.instruments).toEqual([
        { name: "trombone", key: "", voice: 1, raw: "Trombone 1, 2" },
        { name: "trombone", key: "", voice: 2, raw: "Trombone 1, 2" },
      ])
    })
  })

  describe("confidence scores", () => {
    it("returns 1.0 when all fields present", () => {
      const result = parse("Title\narr. Someone\nTrumpet 1")
      expect(result.confidence.overall).toBe(1)
      expect(result.confidence.title).toBe(1)
      expect(result.confidence.credits).toBe(1)
      expect(result.confidence.instruments).toBe(1)
    })

    it("returns 2/3 when one field missing", () => {
      const result = parse("Title\nTrumpet 1")
      expect(result.confidence.overall).toBeCloseTo(2 / 3)
    })

    it("returns 1/3 when two fields missing", () => {
      const result = parse("Title Only")
      expect(result.confidence.overall).toBeCloseTo(1 / 3)
    })

    it("returns 0 when no fields extracted", () => {
      const result = parse("")
      expect(result.confidence.overall).toBe(0)
    })
  })

  describe("edge cases", () => {
    it("handles empty string", () => {
      const result = parse("")
      expect(result.title).toBe("")
      expect(result.credits.arrangers).toEqual([])
      expect(result.instruments).toEqual([])
      expect(result.confidence.overall).toBe(0)
    })

    it("handles whitespace-only input", () => {
      const result = parse("   \n  \n   ")
      expect(result.confidence.overall).toBe(0)
    })

    it("handles single line", () => {
      const result = parse("ON BROADWAY")
      expect(result.title).toBe("ON BROADWAY")
      expect(result.confidence.overall).toBeCloseTo(1 / 3)
    })

    it("skips single-character lines for title", () => {
      const result = parse("x\nReal Title")
      expect(result.title).toBe("Real Title")
    })

    it("preserves raw text in result", () => {
      const raw = "ON BROADWAY\narr. Nowak"
      const result = parse(raw)
      expect(result.raw).toBe(raw)
    })
  })

  describe("regression: fixed bugs", () => {
    it("does not match Copyright as instrument", () => {
      const result = parse("ON BROADWAY\narr. Nowak\nCopyright 2024")
      expect(result.instruments).toEqual([])
      expect(result.title).toBe("ON BROADWAY")
    })

    it("skips copyright line for title", () => {
      const result = parse("(c) 2024 Hal Leonard\nON BROADWAY\narr. Nowak\nTrumpet 1")
      expect(result.title).toBe("ON BROADWAY")
    })

    it("skips © copyright line for title", () => {
      const result = parse("© 2024 Publisher\nSong Title")
      expect(result.title).toBe("Song Title")
    })

    it("does not match Sparrow: as arranger", () => {
      const result = parse("Sparrow: A Symphony\narr. Real Arranger\nFlute 1")
      expect(result.title).toBe("Sparrow: A Symphony")
      expect(result.credits.arrangers).toEqual(["Real Arranger"])
    })

    it("extracts part number from embedded instrument", () => {
      const result = parse("Title\narr. Someone\nPlay Trumpet 2")
      expect(result.instruments[0].name).toBe("trumpet")
      expect(result.instruments[0].voice).toBe(2)
    })
  })

  describe("title selection with lineHeights", () => {
    it("picks the significantly largest line as title", () => {
      const raw = "Small text\nBIG TITLE\narr. Someone\nTrumpet 1"
      // Heights:       20,        50,         18,         18
      const result = parse(raw, [20, 50, 18, 18])
      expect(result.title).toBe("BIG TITLE")
    })

    it("falls back to first remaining line when heights are similar", () => {
      const raw = "First Line\nSecond Line\narr. Someone\nTrumpet 1"
      // Heights:      22,          20,          18,         18
      const result = parse(raw, [22, 20, 18, 18])
      expect(result.title).toBe("First Line")
    })

    it("works without lineHeights (backward compatible)", () => {
      const raw = "First Line\nSecond Line\narr. Someone\nTrumpet 1"
      const result = parse(raw)
      expect(result.title).toBe("First Line")
    })

    it("prefers a title printed twice over a taller logo (two-page cover spread)", () => {
      // Prod file PcxxkJvTCUeDED5VD3oSb: a dealer's sample cover beside the
      // publisher's score cover. The dealer logo "HeBu" is the tallest line.
      const raw = [
        "HAL LEONARD CONCERT BAND SERIES",
        "A HOME ALONE CHRISTMAS",
        "HeBu",
        "Musikverlag GmbH",
        "Performance Time: 8:10",
        "A Home alone christmas",
        "Verlag / Edition: Hal Leonard",
      ].join("\n")
      const result = parse(raw, [54, 107, 184, 65, 44, 65, 44])
      expect(result.title).toBe("A HOME ALONE CHRISTMAS")
    })

    it("ignores one line that OCR returned twice at the same place", () => {
      const raw = "HUGE LOGO\nMoving Along Nicely\nMoving Along Nicely\nsmall a\nsmall b"
      const heights = [200, 100, 100, 40, 40]
      const geometry = {
        centerX: [500, 500, 502, 500, 500],
        centerY: [100, 400, 404, 800, 900],
        heights,
      }
      const result = parse(raw, heights, undefined, undefined, undefined, geometry)
      expect(result.title).toBe("HUGE LOGO")
    })

    it("does not use the repeated rule without line heights", () => {
      const result = parse("First Line\nTwice Printed Title\nTwice Printed Title")
      expect(result.title).toBe("First Line")
    })

    it("ignores a repeated line that is not title-sized (a marking on every staff)", () => {
      const raw = "SONG TITLE\npoco cresc.\nmf\npoco cresc.\nSlight Rit.\nSlight Rit."
      const result = parse(raw, [60, 20, 20, 20, 20, 20])
      expect(result.title).toBe("SONG TITLE")
    })

    it("picks large title even if it is not the first line", () => {
      const raw = "some publisher info\nMY SONG TITLE\narr. Someone\nFlute 1"
      // Heights:          15,              45,          14,       14
      const result = parse(raw, [15, 45, 14, 14])
      expect(result.title).toBe("MY SONG TITLE")
    })

    it("rejects digit/punctuation-only OCR artifacts as title candidates even with large height", () => {
      // Real bug: on a Sammy Nestico cover, a "206/" catalog-number OCR
      // artifact came in with an absurd height (1381 px on a 4796 px page)
      // and beat the real title. Title candidates must have letters.
      const raw = "Christmas Joy\narr. by Sammy Nestico\n 206/"
      const result = parse(raw, [191, 70, 1381])
      expect(result.title).toBe("Christmas Joy")
    })

    it("rejects 'Concert Band' ensemble designation even when it is the largest line", () => {
      // Real bug on note set gZfRLuNo-LA-vz3xVBYTE ("Den Store Stjerna"):
      // the cover's "Concert Band" banner rendered at height 143 while the
      // actual title was at height 93 — the size heuristic latched onto
      // the ensemble designation. Ensemble/series labels are never titles.
      const raw = [
        "DEN STORE STJERNA",
        "The Brightest Star",
        "Svein Gundersen & Trygve Hoff",
        "Arr: Idar Torskangerpoll",
        "Concert Band",
      ].join("\n")
      const result = parse(raw, [93, 83, 93, 90, 143])
      expect(result.title).toBe("DEN STORE STJERNA")
    })

    it.each([
      "Concert Band",
      "Wind Ensemble",
      "Brass Band",
      "Symphonic Band",
      "Marching Band",
      "String Orchestra",
      "Janitsjar",
      "Janitsjarorkester",
      "Full Score",
      "Conductor's Score",
      "Partitur",
      "Grade 2.5",
      "Grade 3",
    ])("rejects '%s' as a title candidate", (designation) => {
      const raw = `Real Title\n${designation}\narr. Someone\nFlute 1`
      // Oversize the designation to force the "significantly largest" path
      const result = parse(raw, [20, 60, 18, 18])
      expect(result.title).toBe("Real Title")
    })
  })

  describe("overview page detection", () => {
    it("classifies Christmas Joy instrument overview as overview", () => {
      const raw = [
        "Christmas Joy",
        "arr. by Sammy Nestico",
        "",
        "Dear Director:",
        'The opening bars of Christmas; The Joy and Spirit call',
        'for a huge "Brassy" sound, which resolves to a smooth',
        '"organ - like" tone at the Religioso. Deck the Halls is',
        "spirited, but a light style is required for the first",
        "section. The Wassail Song has a very light introduction",
        "and background, while melodic lines throughout should be",
        "played in a smooth, flowing style. Jingle Bells has a",
        'light and spirited approach. At letter "H" Woodwind and',
        "Bass should be light and crisp.",
        "",
        "Sincerely,",
        "Sammy Nestico",
        "Sammy Nestico",
        "",
        "1 Conductor",
        "1 C Piccolo",
        "6-1st & 2nd Flutes",
        "2-1st & 2nd Oboes",
        "2-1st & 2nd Bassoons",
        "1 Eb Clarinet",
        "4- 1st Bb Clarinet",
        "4 - 2nd Bb Clarinet",
        "4-3rd Bb Clarinet",
        "2 Eb Alto Clarinet",
        "2 Bb Bass Clarinet",
        "1-1st Eb Alto Saxophone",
        "1-2nd Eb Alto Saxophone",
        "1 Bb Tenor Saxophone",
        "1 Eb Baritone Saxophone",
        "3-1st Bb Cornet",
        "3-2nd Bb Cornet",
        "3-3rd Bb Cornet",
        "2-1st & 2nd Horns in F",
        "2-3rd & 4th Horns in F",
        "2-1st Trombone",
        "2-2nd Trombone",
        "2-3rd Trombone",
        "2 Baritone (Bass Clef)",
        "2 Baritone (Treble Clef)",
        "1 String Bass",
        "5 Basses",
        "3 Percussion",
        "3 Timpani, Bells & Chimes",
      ].join("\n")

      const result = parse(raw)

      expect(result.pageType).toBe("overview")
      expect(result.title).toBe("Christmas Joy")
      expect(result.credits.arrangers).toEqual(["Sammy Nestico"])

      const names = new Set(result.instruments.map((i) => i.name))
      // All instrument families should be detected (conductor lines are skipped)
      expect(names).toContain("piccolo")
      expect(names).toContain("flute")
      expect(names).toContain("oboe")
      expect(names).toContain("bassoon")
      expect(names).toContain("clarinet")
      expect(names).toContain("alto clarinet")
      expect(names).toContain("bass clarinet")
      expect(names).toContain("alto sax")
      expect(names).toContain("tenor sax")
      expect(names).toContain("baritone sax")
      expect(names).toContain("cornet")
      expect(names).toContain("horn")
      expect(names).toContain("trombone")
      expect(names).toContain("baritone")
      expect(names).toContain("string bass")
      expect(names).toContain("tuba")
      expect(names).toContain("percussion")
      expect(names).toContain("timpani")

      // Verify key/voice categories for instruments with transposition keys
      const byName = (name: string) => result.instruments.filter((i) => i.name === name)

      // C Piccolo
      expect(byName("piccolo")).toEqual([
        expect.objectContaining({ key: "C", voice: 1 }),
      ])

      // Eb Clarinet + 1st/2nd/3rd Bb Clarinet = 4 entries
      const clarinets = byName("clarinet")
      expect(clarinets.filter((i) => i.key === "Eb")).toHaveLength(1)
      expect(clarinets.filter((i) => i.key === "Bb").map((i) => i.voice).sort()).toEqual([1, 2, 3])

      // Eb Alto Clarinet
      expect(byName("alto clarinet")).toEqual([
        expect.objectContaining({ key: "Eb", voice: 1 }),
      ])

      // Bb Bass Clarinet
      expect(byName("bass clarinet")).toEqual([
        expect.objectContaining({ key: "Bb", voice: 1 }),
      ])

      // 1st/2nd Eb Alto Sax
      expect(byName("alto sax").map((i) => i.voice).sort()).toEqual([1, 2])

      // 1st/2nd/3rd Bb Cornet
      const cornets = byName("cornet")
      expect(cornets).toHaveLength(3)
      expect(cornets.map((i) => i.voice).sort()).toEqual([1, 2, 3])
      expect(cornets.every((i) => i.key === "Bb")).toBe(true)

      // 1st-4th Horns in F
      const horns = byName("horn")
      expect(horns).toHaveLength(4)
      expect(horns.map((i) => i.voice).sort()).toEqual([1, 2, 3, 4])
      expect(horns.every((i) => i.key === "F")).toBe(true)

      // 1st/2nd/3rd Trombone
      expect(byName("trombone").map((i) => i.voice).sort()).toEqual([1, 2, 3])
    })

    it("produces instrument groups from overview entries", () => {
      const raw = [
        "Christmas Joy",
        "arr. by Sammy Nestico",
        "",
        "Dear Director:",
        'The opening bars of Christmas; The Joy and Spirit call',
        'for a huge "Brassy" sound, which resolves to a smooth',
        '"organ - like" tone at the Religioso. Deck the Halls is',
        "spirited, but a light style is required for the first",
        "section. The Wassail Song has a very light introduction",
        "and background, while melodic lines throughout should be",
        "played in a smooth, flowing style. Jingle Bells has a",
        'light and spirited approach. At letter "H" Woodwind and',
        "Bass should be light and crisp.",
        "",
        "Sincerely,",
        "Sammy Nestico",
        "Sammy Nestico",
        "",
        "1 Conductor",
        "1 C Piccolo",
        "6-1st & 2nd Flutes",
        "2-1st & 2nd Oboes",
        "2-1st & 2nd Bassoons",
        "1 Eb Clarinet",
        "4- 1st Bb Clarinet",
        "4 - 2nd Bb Clarinet",
        "4-3rd Bb Clarinet",
        "2 Eb Alto Clarinet",
        "2 Bb Bass Clarinet",
        "1-1st Eb Alto Saxophone",
        "1-2nd Eb Alto Saxophone",
        "1 Bb Tenor Saxophone",
        "1 Eb Baritone Saxophone",
        "3-1st Bb Cornet",
        "3-2nd Bb Cornet",
        "3-3rd Bb Cornet",
        "2-1st & 2nd Horns in F",
        "2-3rd & 4th Horns in F",
        "2-1st Trombone",
        "2-2nd Trombone",
        "2-3rd Trombone",
        "2 Baritone (Bass Clef)",
        "2 Baritone (Treble Clef)",
        "1 String Bass",
        "5 Basses",
        "3 Percussion",
        "3 Timpani, Bells & Chimes",
      ].join("\n")

      const result = parse(raw)
      const groups = groupOverviewInstruments(result.instruments)

      // 28 overview lines produce 28 groups. Multi-voice listings
      // ("1st & 2nd Oboes") stay as a single group because they represent
      // one physical sheet shared between both players.
      expect(groups).toHaveLength(28)

      // Multi-voice lines remain as single groups
      const flutes = groups.find((g) => g.name === "flute")!
      expect(flutes.voices).toEqual([1, 2])

      const horns1 = groups.find((g) => g.name === "horn" && g.voices.includes(1))!
      expect(horns1.voices).toEqual([1, 2])

      const horns2 = groups.find((g) => g.name === "horn" && g.voices.includes(3))!
      expect(horns2.voices).toEqual([3, 4])

      // Single-voice lines are individual groups
      const bbClarinets = groups.filter((g) => g.name === "clarinet" && g.key === "Bb")
      expect(bbClarinets).toHaveLength(3)
      expect(bbClarinets.map((g) => g.voices)).toEqual([[1], [2], [3]])

      // Clef variants produce separate groups
      const baritones = groups.filter((g) => g.name === "baritone" && !g.key)
      expect(baritones).toHaveLength(2)
      expect(baritones.map((g) => g.clef)).toEqual(["bass", "treble"])
    })
  })

  describe("Norwegian content", () => {
    it("parses Norwegian credits and instrument", () => {
      const raw = `
        Ja, vi elsker
        tekst og musikk av Bjørnstjerne Bjørnson
        arrangert av Per Hansen
        Trompet 1
      `
      const result = parse(raw)
      expect(result.title).toBe("Ja, vi elsker")
      expect(result.credits.composers).toEqual(["Bjørnstjerne Bjørnson"])
      expect(result.credits.lyricists).toEqual(["Bjørnstjerne Bjørnson"])
      expect(result.credits.arrangers).toEqual(["Per Hansen"])
      expect(result.instruments[0].name).toBe("trumpet")
    })
  })
})

describe("toPageFiling", () => {
  it("converts ParseResult to PageFiling", () => {
    const result = parse("ON BROADWAY\narr. Jerry Nowak\nTrumpet 2")
    const filing = toPageFiling(result)
    expect(filing).toEqual({
      title: "ON BROADWAY",
      arranger: "Jerry Nowak",
      instrument: "trumpet",
      key: "",
      voice: 2,
    })
  })

  it("uses first instrument by default", () => {
    const result = parse("Title\narr. Someone\nTrombone 1, 2")
    const filing = toPageFiling(result)
    expect(filing.instrument).toBe("trombone")
    expect(filing.voice).toBe(1)
  })

  it("selects instrument by index", () => {
    const result = parse("Title\narr. Someone\nTrombone 1, 2")
    const filing = toPageFiling(result, 1)
    expect(filing.instrument).toBe("trombone")
    expect(filing.voice).toBe(2)
  })

  it("defaults to empty when no instruments found", () => {
    const result = parse("Title\narr. Someone")
    const filing = toPageFiling(result)
    expect(filing.instrument).toBe("")
    expect(filing.voice).toBe(1)
  })

  it("defaults to empty arranger when none found", () => {
    const result = parse("Title\nTrumpet 1")
    const filing = toPageFiling(result)
    expect(filing.arranger).toBe("")
  })

  it("includes transposition key when present", () => {
    const result = parse("Title\narr. Someone\nClarinet in Bb")
    const filing = toPageFiling(result)
    expect(filing.key).toBe("Bb")
    expect(filing.instrument).toBe("clarinet")
  })

  it("defaults to empty key when not specified", () => {
    const result = parse("Title\narr. Someone\nTrombone 1")
    const filing = toPageFiling(result)
    expect(filing.key).toBe("")
  })
})

describe('flex "Part N in <key>" transposition marker', () => {
  // Brass-band / flex parts print the transposition on a line of its own
  // under the instrument name; the name line carries no key. Two different
  // transpositions of the same part must stay in separate slots.
  it("fills the key from the part line when the name line lacks one", () => {
    const result = parse("Clarinet 1/Repiano Cornet (B.B.)\nPart 1 in Bb")
    expect(result.instruments[0]).toMatchObject({ name: "clarinet", key: "Bb" })
  })

  it("does not override a key already read from the instrument name", () => {
    // "Eb Clarinet" → key Eb from the name; the part line must not clobber it.
    const result = parse("Eb Clarinet/Soprano Cornet (B.B.)\nPart 1 in Eb =145")
    expect(result.instruments[0]).toMatchObject({ name: "clarinet", key: "Eb" })
  })

  it("reads the part marker from the unfiltered instrument source", () => {
    // On notation-heavy pages the part line survives only in raw OCR while
    // the spatially filtered text is near-empty.
    const result = parse("25 . = 76", undefined, undefined, {
      text: "Clarinet 1/Repiano Cornet (B.B.)\nPart 1 in Bb",
    })
    expect(result.instruments[0]).toMatchObject({ name: "clarinet", key: "Bb" })
  })

  it("keeps the raw label over a flex part line when the header lost the label", () => {
    // Pie Jesu (2026-11-30): the header text took "Bass Trombone/String Bass"
    // for a composer credit and kept only "Part 7 in C".
    const header = "Pie Jesu\nAndrew Lloyd Webber\nBass Trombone/String Bass\narr.John Philip Hannevik\nPart 7 in C"
    const result = parse(header, undefined, [0.04, 0.04, 0.04, 0.05, 0.05], {
      text: header,
      lineYPositions: [0.04, 0.04, 0.04, 0.05, 0.05],
    })
    expect(result.instruments.map((i) => i.name)).not.toContain("part 7")
  })

  it("reads a flex part that names no instrument as its own voice", () => {
    expect(parse("Part 6 in Eb\nVeni, Veni Emmanuel").instruments).toMatchObject([
      { name: "part 6", key: "Eb", label: "Part 6 in Eb" },
    ])
  })

  it("handles 'Super Part in <key>' and part suffixes like 7a", () => {
    expect(parse("Horn\nSuper Part in F").instruments[0]).toMatchObject({ key: "F" })
    expect(parse("Baritone Sax\nPart 7a in Eb").instruments[0]).toMatchObject({ key: "Eb" })
  })

  it("does not apply a part key to multi-instrument pages", () => {
    // A conductor-score-like page with two distinct instruments must not be
    // blanketed with a single part key.
    // (Stacked right under each other the two names would be one shared part.)
    const result = parse("Flute\nAllegro\nTrombone\nPart 1 in Bb")
    const names = new Set(result.instruments.map((i) => i.name))
    expect(names.size).toBeGreaterThan(1)
    for (const inst of result.instruments) expect(inst.key).toBe("")
  })
})

describe("page-clef fallback", () => {
  it("attaches the page clef to a single-instrument baritone page with no OCR'd glyph", () => {
    // Image-2 scenario: OCR returned just "Baritone" — the tiny header
    // glyph next to the name was too small to recognise. Template matching
    // against the first staff system picked up the bass clef, and we trust
    // it as the page's clef.
    const result = parse("Christmas Joy\narr. by Sammy Nestico\nBaritone", undefined, undefined, undefined, "bass")
    expect(result.instruments).toHaveLength(1)
    expect(result.instruments[0]).toMatchObject({ name: "baritone", clef: "bass" })
  })

  it("attaches the page clef even when OCR dropped the glyph after baritone", () => {
    // Image-1 scenario when OCR-wobble patterns miss: template says treble.
    const result = parse("Baritone - 2", undefined, undefined, undefined, "treble")
    expect(result.instruments[0]).toMatchObject({ name: "baritone", clef: "treble" })
  })

  it("does not attach a template-detected C clef to a euphonium page", () => {
    // Cirque Du Soleil (2026-12-13): page 2 of the euphonium part read "c"
    // from the template detector while page 1 read "bass", so the part was
    // shown as two short voices. Euphonium editions are treble or bass only.
    const result = parse("EUPHONIUM - 2", undefined, undefined, undefined, "c")
    expect(result.instruments[0]).toMatchObject({ name: "euphonium", pageIndex: 2 })
    expect(result.instruments[0].clef).toBeUndefined()
  })

  it("keeps the OCR-derived clef when one is present, ignoring the page clef", () => {
    // The OCR was clear about (T.C.) — don't let a mis-detected page clef
    // override an explicit disambiguator on the label itself.
    const result = parse("Baritone T.C. 1", undefined, undefined, undefined, "bass")
    expect(result.instruments[0]).toMatchObject({ name: "baritone", clef: "treble" })
  })

  it("does not attach the page clef on multi-instrument pages", () => {
    // Conductor-score / overview: the first staff's clef belongs to flute,
    // not to trombone or tuba — applying it to everyone would mis-tag the
    // low brass. Skip the fallback when the page has more than one
    // distinct instrument.
    const result = parse("Flute\nTrombone\nTuba", undefined, undefined, undefined, "treble")
    expect(result.instruments.every((e) => e.clef === undefined)).toBe(true)
  })

  it("does not attach a page clef to a fixed-clef instrument", () => {
    // A flute page's template detector misread a stray glyph as a bass clef.
    // Flute has no B.C. variant — the implicit clef is treble. Stamping
    // bass here would mis-file the part. Skip the fallback when the
    // instrument family has a single fixed clef.
    const flute = parse("1st Flute", undefined, undefined, undefined, "bass")
    expect(flute.instruments[0]).toMatchObject({ name: "flute" })
    expect(flute.instruments[0].clef).toBeUndefined()

    const bassoon = parse("1st Bassoon - 2", undefined, undefined, undefined, "treble")
    expect(bassoon.instruments[0]).toMatchObject({ name: "bassoon" })
    expect(bassoon.instruments[0].clef).toBeUndefined()

    const percussion = parse("Percussion I - 2", undefined, undefined, undefined, "bass")
    expect(percussion.instruments[0]).toMatchObject({ name: "percussion" })
    expect(percussion.instruments[0].clef).toBeUndefined()
  })

})

describe("slash-wrapped doubling label", () => {
  it("joins a label ending in '/' with the instrument line after the title", () => {
    // Set xwAKftfzn4yBveZz9j6N4, side 40: the label wraps over two rows and
    // OCR's y-order puts the title between them. Read as two instruments,
    // the euphonium lost its clef and voice-dedupe folded the bass-clef solo
    // into it. The label names two instruments, so it is one shared part.
    const header = [
      "Solo Euphonium/",
      "Et lys imot mørketida",
      "Trombone Bb (TC)",
      "Trygve Hoff",
      "Arr.: Haakon Esplo",
    ].join("\n")
    const result = parse(header, undefined, undefined, undefined, "treble")
    expect(result.instruments).toHaveLength(1)
    expect(result.instruments[0]).toMatchObject({
      name: "euphonium+trombone",
      label: "Solo Euphonium/Trombone Bb (TC)",
      voice: 0,
      clef: "treble",
    })
    expect(result.title).toBe("Et lys imot mørketida")
  })

  it("leaves a trailing '/' alone when no instrument line follows", () => {
    const result = parse("Solo Euphonium/\nEt lys imot mørketida\nTrygve Hoff")
    expect(result.instruments).toHaveLength(1)
    expect(result.instruments[0]).toMatchObject({ name: "euphonium", voice: 0 })
    expect(result.title).toBe("Et lys imot mørketida")
  })
})

describe("parse with line geometry", () => {
  // Same three-column list as the matchInstruments test, fed through
  // parse() as an instrument source with a blank line in it, so geometry
  // must follow each line's original index, not its position after blanks
  // are dropped.
  const rows: Array<[string, number, number, number]> = [
    ["INSTRUMENTATION", 2029, 1428, 68],
    ["", 0, 0, 0],
    ["4 Percussion II (Suspended", 2885, 1711, 66],
    ["4 Horn in F", 1766, 1727, 68],
    ["| Conductor", 848, 1745, 65],
    ["Cymbal, Wind Chimes,", 2969, 1791, 66],
    ["4 Trombone", 1770, 1805, 68],
    ["8 C Flute", 804, 1821, 75],
    ["Cabasa)", 2789, 1869, 68],
  ]
  const instrumentSource = {
    text: rows.map(([t]) => t).join("\n"),
    lineHeights: rows.map(([, , , h]) => h),
    geometry: {
      centerX: rows.map(([, x]) => x),
      centerY: rows.map(([, , y]) => y),
      heights: rows.map(([, , , h]) => h),
    },
  }

  it("joins a wrapped percussion label only with lines from its own column", () => {
    const result = parse("", undefined, undefined, instrumentSource)
    const perc = result.instruments.find((e) => e.name === "percussion" && e.voice === 2)
    expect(perc?.raw).toBe("Percussion II (Suspended Cymbal, Wind Chimes, Cabasa)")
    const names = new Set(result.instruments.map((e) => e.name))
    expect(names).toContain("horn")
    expect(names).toContain("flute")
  })
})

describe("cue labels inside the music", () => {
  // The Polar Express, Alto Sax 2 page 2 (2026-11-16): the header names the
  // part, the music carries two cue labels.
  const rawLines = (lines: string[]) => ({ text: lines.join("\n") })

  it("keeps a part page whose music carries a few cues an instrument page", () => {
    const result = parse(
      "Eb ALTO SAXOPHONE 2",
      undefined,
      [0.04],
      rawLines(["Eb ALTO SAXOPHONE 2", "sfz f", "Slower, sweetly", "Cl. 2", "Play", "Tbn.", "The Polar Express - 2"]),
    )
    expect(result.pageType).toBe("instrument")
    expect(result.instruments.map((i) => `${i.name} ${i.voice}`)).toEqual(["alto sax 2"])
  })

  it("drops cues under a label that ends in a clef note like (B.B.), and keeps the part key", () => {
    // Fra Jul i Blåfjell, Trumpet 1 (2026-12-13): "(B.B.)" (brass-band treble
    // clef) read as an abbreviated staff label, so the flute cues stayed, the
    // page named two instruments and "Part 3 in Bb" gave it no key.
    const header = ["Trumpet 1/Solo Comet (B.B.)", "Musikk: G.Bøhren/B.Äserud", "Part 3 in Bb", "Fra Jul i Blåfjell"]
    const result = parse(
      header.join("\n"),
      undefined,
      [0.036, 0.042, 0.045, 0.045],
      rawLines([...header, "Play", "0 Flute", "36 =110 Flute", "Flute", "187 : 110 Flute"]),
    )
    expect(result.instruments.map((i) => `${i.name} ${i.key} ${i.voice}`)).toEqual(["trumpet Bb 1"])
  })

  it("keeps a percussion part's umbrella label when the header kept only its equipment", () => {
    const result = parse(
      "Arranged by MICHAEL SWEENEY\nMarimba",
      undefined,
      [0.12, 0.14],
      rawLines(["From WEST SIDE STORY", "MAMBO", "MALLET PERCUSSION", "Marimba, Xylophone, Bells", "Marimba"]),
    )
    expect(result.instruments.map((i) => i.name)).toContain("mallet percussion")
  })

  it("reads a score page as an overview when OCR misread most staff labels", () => {
    // Rail Riffs score (2026-11-16): the filter kept a few abbreviated staff
    // labels, the raw lines name only four instruments ("Pice." is a misread).
    const result = parse(
      "o\nPicc.\nBsn. )21\nCls.",
      undefined,
      [0.06, 0.07, 0.23, 0.33],
      rawLines(["Picc.", "Pice.", "Fls. 1", "Ob.", "A. Saxes", "T. Sax.", "B. Sax."]),
    )
    expect(result.pageType).toBe("overview")
  })

  it("still reads a score page whose header names a staff as an overview", () => {
    const result = parse(
      "Flute",
      undefined,
      undefined,
      rawLines(["Flute", "Oboe", "Bassoon", "Bb Clarinet 1", "Alto Sax", "Trumpet 1", "Horn in F", "Trombone", "Tuba"]),
    )
    expect(result.pageType).toBe("overview")
  })
})

describe("shared parts and page type", () => {
  it("files a part page whose label names three instruments as an instrument page", () => {
    // Before: three names made the page an overview with no voice.
    const result = parse("Trombones\nBaritone BC\nBassoon\nA Snowy Christmas Day\nby Jerry Williams")
    expect(result.pageType).toBe("instrument")
    expect(result.instruments).toHaveLength(1)
    expect(result.instruments[0]).toMatchObject({
      name: "trombone+baritone+bassoon",
      label: "Trombones / Baritone BC / Bassoon",
      voice: 1,
    })
    expect(result.title).toBe("A Snowy Christmas Day")
  })

  it("reads the whole label from the unfiltered lines when the filtered ones lost a line", () => {
    const raw = {
      text: "Trombones\nBaritone BC\nBassoon",
      lineYPositions: [0.06, 0.075, 0.09],
    }
    const result = parse("Baritone BC\nA Snowy Christmas Day", undefined, undefined, raw)
    expect(result.instruments.map((i) => i.name)).toEqual(["trombone+baritone+bassoon"])
    expect(result.pageType).toBe("instrument")
  })

  it("still calls an instrument list an overview, with its shared line as one voice", () => {
    const list = [
      "Instrumentation",
      "C Flute-Piccolo. . .. . .",
      "Bb Clarinet I . . .",
      "Bb Clarinet II . . .",
      "Oboe (opt.)....",
      "Bassoon (opt.)*",
      "Eb Alto Sax I . . .",
      "Bb Trumpet I ...",
      "F Horns (opt.)",
      "Trombones*",
      "Baritone B.C.*",
      "Tuba*",
      "Percussion......",
    ].join("\n")
    const result = parse(list)
    expect(result.pageType).toBe("overview")
    const groups = groupOverviewInstruments(result.instruments)
    expect(groups[0]).toMatchObject({ name: "flute+piccolo", key: "C", voices: [1], label: "C Flute-Piccolo" })
    expect(groups.map((g) => g.name)).toContain("trombone")
    expect(groups.map((g) => g.name)).toContain("bassoon")
    expect(groups.some((g) => g.name.includes("trombone+"))).toBe(false)
  })

  it("still calls a conductor score page an overview", () => {
    const labels = ["Flute", "Oboe", "Bassoon", "Clarinet in Bb 1", "Alto Saxophone", "Trumpet in Bb 1", "Horn in F", "Trombone", "Tuba"]
    const y = labels.map((_, i) => 0.12 + i * 0.09)
    const source = { text: labels.join("\n"), lineYPositions: y }
    const result = parse("In The Bleak Midwinter\nScore", undefined, undefined, source)
    expect(result.pageType).toBe("overview")
    expect(result.instruments.every((i) => !i.name.includes("+"))).toBe(true)
    expect(result.instruments).toHaveLength(9)
  })

  it("files a percussion page with a stacked equipment label under percussion", () => {
    const result = parse("Snare Drum\nCymbals\nBass Drum\nSleigh Bells\nTemple Blocks\nA Snowy Christmas Day")
    expect(result.pageType).toBe("instrument")
    expect(result.instruments).toEqual([
      {
        name: "percussion",
        key: "",
        voice: 1,
        raw: "Snare Drum, Cymbals, Bass Drum, Sleigh Bells",
        equipment: ["snare drum", "cymbals", "bass drum", "bells"],
      },
    ])
  })

  it("keeps a percussion page with an umbrella label an instrument page", () => {
    const result = parse("Percussion II:\nFinger Cymbals\nBells\nA Christmas Suite")
    expect(result.pageType).toBe("instrument")
    expect(result.instruments[0]).toMatchObject({ name: "percussion", voice: 2 })
  })
})

describe("a song book's first page", () => {
  // Line heights as read on 2026-11-17 (Marc Reift EMR56751): the book's
  // name is the tallest line, but the instrument matcher takes it together
  // with the label under it, and the title pick lands on a numbered song.
  const lines = [
    "3 in Bb",
    "12 Easy Christmas Songs",
    "(3rd) Bb Clarinet",
    "(3rd) Bb Trumpet",
    "1. O Come, All Ye Faithful",
    "Arr.: Jirka Kadlec",
    "Adeste fideles",
    "2. Good King Wenceslas",
    "Arr.: Jirka Kadlec",
  ]
  const heights = [62, 198, 60, 63, 92, 65, 60, 110, 65]

  it("is titled by the book's name, not by one of its songs", () => {
    expect(parse(lines.join("\n"), heights).title).toBe("12 Easy Christmas Songs")
  })

  it("keeps the song as the title on a page that prints no book name", () => {
    const later = ["3 in Bb / (3rd) Bb Clarinet / (3rd) Bb Trumpet", "7. Silent Night", "Arr.: Jirka Kadlec", "Stille Nacht"]
    expect(parse(later.join("\n"), [60, 95, 65, 60]).title).toBe("7. Silent Night")
  })
})

it("does not take a bracketed subtitle above the title as the title", () => {
  const lines = ["(From Walt Disney's THE HUNCHBACK OF NOTRE DAME)", "THE HUNCHBACK OF NOTRE DAME", "Soundtrack Highlights"]
  expect(parse(lines.join("\n"), [68, 110, 86]).title).toBe("THE HUNCHBACK OF NOTRE DAME")
})

describe("a flex part that names its instruments (Carol Of The Bells, 2026-11-24)", () => {
  // The lines of the page's header as OCR read them, with their place.
  const header: Array<[text: string, y: number, x: number, h: number]> = [
    ["3 in C", 171, 341, 65],
    ["Carol Of The Bells", 209, 1624, 137],
    ["(1st) Trombone", 250, 457, 65],
    ["(1st) Baritone", 326, 435, 65],
    ["Ukrainian Folk Song", 355, 1619, 95],
    ["Jirka Kadlec", 429, 2837, 62],
    ["d.=64", 592, 872, 92],
  ]
  const read = (lines: typeof header) =>
    parse(
      lines.map((l) => l[0]).join("\n"),
      lines.map((l) => l[3]),
      lines.map((l) => l[1] / 4300),
      undefined,
      undefined,
      { centerX: lines.map((l) => l[2]), centerY: lines.map((l) => l[1]), heights: lines.map((l) => l[3]) },
    )

  it("is a part page with the shared voice, its key and the song's title", () => {
    const result = read(header)
    expect(result.pageType).toBe("instrument")
    expect(result.title).toBe("Carol Of The Bells")
    expect(result.instruments).toEqual([
      expect.objectContaining({
        name: "trombone+baritone",
        key: "C",
        voice: 1,
        label: "(1st) Trombone / (1st) Baritone",
      }),
    ])
  })

  it("gives page 2 of the part the same voice and label", () => {
    const [first] = read(header).instruments
    const [second] = parse("3 in C ((1st) Trombone / (1st) Baritone)\n87 G").instruments
    for (const field of ["name", "key", "voice", "label"] as const) expect(second[field]).toBe(first[field])
  })

  it("reads the key of '1 in C' over a name without one", () => {
    expect(parse("1 in C\nFlute").instruments[0]).toMatchObject({ name: "flute", key: "C" })
  })
})

describe("a drumline part with a credit for the percussion writer", () => {
  // Uprising (2026-12-10). The credit read as the label "Percussion", and on
  // a page of percussion names only that entry named the page.
  const header = [
    "Words and Music by MATTHEW BELLAMY",
    "UPRISING",
    "Snare",
    "Arranged by TOM WALLACE",
    "Percussion by TONY McCUTCHEN",
  ]
  const y = [0.07, 0.07, 0.07, 0.08, 0.08]
  const heights = [31, 85, 43, 31, 32]
  const read = (lines: string[]) =>
    parse(lines.join("\n"), heights, y, { text: lines.join("\n"), lineHeights: heights, lineYPositions: y })

  it("names the part by its own label, in the header text and in the unfiltered lines", () => {
    const result = read(header)
    expect(result.pageType).toBe("instrument")
    expect(result.instruments.map((i) => i.name)).toEqual(["snare drum"])
    expect(result.title).toBe("UPRISING")
  })

  it("is still a part page when the label is a drumline name", () => {
    const result = read(header.map((line) => (line === "Snare" ? "Quint Toms" : line)))
    expect(result.pageType).toBe("instrument")
    expect(result.instruments.map((i) => i.name)).toEqual(["tenor drums"])
  })

  it("never takes the credit for the title", () => {
    const lines = ["Synth", "Arranged by TOM WALLACE", "Percussion by TONY McCUTCHEN"]
    expect(parse(lines.join("\n")).title).not.toBe("Percussion by TONY McCUTCHEN")
  })
})
