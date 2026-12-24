import { describe, it, expect } from "vitest"
import { extractCredits, splitNames } from "./credits.js"

describe("splitNames", () => {
  it("splits comma-separated names", () => {
    expect(splitNames("John Smith, Jane Doe")).toEqual(["John Smith", "Jane Doe"])
  })

  it("splits names with 'and'", () => {
    expect(splitNames("John Smith and Jane Doe")).toEqual(["John Smith", "Jane Doe"])
  })

  it("splits names with 'og' (Norwegian)", () => {
    expect(splitNames("John Smith og Jane Doe")).toEqual(["John Smith", "Jane Doe"])
  })

  it("splits names with commas and 'and'", () => {
    expect(splitNames("Alice, Bob and Charlie")).toEqual(["Alice", "Bob", "Charlie"])
  })

  it("handles single name", () => {
    expect(splitNames("John Smith")).toEqual(["John Smith"])
  })

  it("fixes OCR artifact: 'andjerry' → 'and jerry'", () => {
    expect(splitNames("Mike StollerandJerry Leiber")).toEqual(["Mike Stoller", "Jerry Leiber"])
  })

  it("fixes OCR artifact with 'og'", () => {
    expect(splitNames("PerogJens")).toEqual(["Per", "Jens"])
  })

  it("trims whitespace", () => {
    expect(splitNames("  John , Jane  ")).toEqual(["John", "Jane"])
  })

  it("handles empty string", () => {
    expect(splitNames("")).toEqual([])
  })
})

describe("extractCredits", () => {
  it("extracts arranger from 'arr.' format", () => {
    const { credits } = extractCredits(["arr. Jerry Nowak"])
    expect(credits.arrangers).toEqual(["Jerry Nowak"])
  })

  it("extracts arranger from 'arr:' format", () => {
    const { credits } = extractCredits(["arr: John Smith"])
    expect(credits.arrangers).toEqual(["John Smith"])
  })

  it("extracts arranger from 'Arranged by' format", () => {
    const { credits } = extractCredits(["Arranged by John Smith"])
    expect(credits.arrangers).toEqual(["John Smith"])
  })

  it("extracts arranger from 'arrangert av' (Norwegian)", () => {
    const { credits } = extractCredits(["arrangert av Per Hansen"])
    expect(credits.arrangers).toEqual(["Per Hansen"])
  })

  it("extracts composers from 'music by'", () => {
    const { credits } = extractCredits(["music by John Lennon"])
    expect(credits.composers).toEqual(["John Lennon"])
  })

  it("extracts lyricists from 'words by'", () => {
    const { credits } = extractCredits(["words by Paul McCartney"])
    expect(credits.lyricists).toEqual(["Paul McCartney"])
  })

  it("extracts both composers and lyricists from 'words and music by'", () => {
    const { credits } = extractCredits(["words and music by Lennon and McCartney"])
    expect(credits.composers).toEqual(["Lennon", "McCartney"])
    expect(credits.lyricists).toEqual(["Lennon", "McCartney"])
  })

  it("extracts both from 'tekst og musikk av' (Norwegian)", () => {
    const { credits } = extractCredits(["tekst og musikk av Per og Jens"])
    expect(credits.composers).toEqual(["Per", "Jens"])
    expect(credits.lyricists).toEqual(["Per", "Jens"])
  })

  it("extracts recording artists from 'as recorded by'", () => {
    const { credits } = extractCredits(["as recorded by The Beatles"])
    expect(credits.recordingArtists).toEqual(["The Beatles"])
  })

  it("extracts recording artists from 'performed by'", () => {
    const { credits } = extractCredits(["performed by Miles Davis"])
    expect(credits.recordingArtists).toEqual(["Miles Davis"])
  })

  it("extracts Norwegian recording artists from 'innspilt av'", () => {
    const { credits } = extractCredits(["innspilt av a-ha"])
    expect(credits.recordingArtists).toEqual(["a-ha"])
  })

  it("splits multiple names in credit lines", () => {
    const { credits } = extractCredits(["music by Cynthia Weil, Mike Stoller and Jerry Leiber"])
    expect(credits.composers).toEqual(["Cynthia Weil", "Mike Stoller", "Jerry Leiber"])
  })

  it("tracks matched line indices", () => {
    const { matchedIndices } = extractCredits(["ON BROADWAY", "arr. Nowak", "Trumpet 1"])
    expect(matchedIndices.has(1)).toBe(true)
    expect(matchedIndices.has(0)).toBe(false)
    expect(matchedIndices.has(2)).toBe(false)
  })

  it("does not match 'Sparrow:' as arranger (word boundary)", () => {
    const { credits } = extractCredits(["Sparrow: A Symphony"])
    expect(credits.arrangers).toEqual([])
  })

  it("extracts multiple credit types from multiple lines", () => {
    const { credits } = extractCredits([
      "words and music by Lennon and McCartney",
      "arr. George Martin",
      "as recorded by The Beatles",
    ])
    expect(credits.composers).toEqual(["Lennon", "McCartney"])
    expect(credits.lyricists).toEqual(["Lennon", "McCartney"])
    expect(credits.arrangers).toEqual(["George Martin"])
    expect(credits.recordingArtists).toEqual(["The Beatles"])
  })

  it("returns empty credits for unrelated lines", () => {
    const { credits } = extractCredits(["ON BROADWAY", "Trumpet 1"])
    expect(credits.composers).toEqual([])
    expect(credits.lyricists).toEqual([])
    expect(credits.arrangers).toEqual([])
    expect(credits.recordingArtists).toEqual([])
  })

  it("extracts unprefixed composers from a '&'-connected name line", () => {
    const { credits } = extractCredits([
      "DEN STORE STJERNA",
      "Svein Gundersen & Trygve Hoff",
      "Arr: Idar Torskangerpoll",
    ])
    expect(credits.composers).toEqual(["Svein Gundersen", "Trygve Hoff"])
    expect(credits.arrangers).toEqual(["Idar Torskangerpoll"])
  })

  it("extracts unprefixed composers from a slash-connected name line", () => {
    const { credits } = extractCredits(["Lennon/McCartney", "Arr: George Martin"])
    expect(credits.composers).toEqual(["Lennon", "McCartney"])
  })

  it.each([
    "Fanfare & Funk", "Concert Band / Harmonie", "Slow & Steady", "Melody and Phrasing Skill", "Flute/Oboe",
    "Eb Clarinet/Eb Cornet", "Snare Drum/Bass Drum/Mark Tree", "Words and Music",
  ])("does not read %s as composers", (line) => {
    expect(extractCredits([line]).credits.composers).toEqual([])
  })

  it("uses up a subtitle, so it is no title, but leaves a part label for the instruments", () => {
    expect([...extractCredits(["Slow & Steady", "Flute/Oboe"]).matchedIndices]).toEqual([0])
  })

  it("finds the composers below a line that names nobody", () => {
    const { credits } = extractCredits(["Fanfare & Funk", "Svein Gundersen & Trygve Hoff"])
    expect(credits.composers).toEqual(["Svein Gundersen", "Trygve Hoff"])
  })

  it("keeps a composer whose surname is an instrument", () => {
    expect(extractCredits(["Trevor Horn & Bruce Woolley"]).credits.composers).toEqual(["Trevor Horn", "Bruce Woolley"])
  })

  it("does not pick up a single name without an explicit prefix", () => {
    const { credits } = extractCredits(["John Williams", "Arr: Jerry Nowak"])
    expect(credits.composers).toEqual([])
  })

  it("does not pick up arbitrary title-like text as composers", () => {
    const { credits } = extractCredits(["The Brightest Star", "Arr: X"])
    expect(credits.composers).toEqual([])
  })

  it("skips unprefixed detection when composers are already found", () => {
    const { credits } = extractCredits([
      "music by John Williams",
      "Svein Gundersen & Trygve Hoff",
    ])
    expect(credits.composers).toEqual(["John Williams"])
  })

  it("extracts composers from 'Musikk:' (Norwegian colon form)", () => {
    const { credits } = extractCredits(["Musikk: Carl-Andreas Næss"])
    expect(credits.composers).toEqual(["Carl-Andreas Næss"])
  })

  it("extracts lyricists from 'Tekst:' (Norwegian colon form)", () => {
    const { credits } = extractCredits(["Tekst: Grethe Myhre Skottene"])
    expect(credits.lyricists).toEqual(["Grethe Myhre Skottene"])
  })

  it("extracts both roles when 'Musikk:' and 'Tekst:' share a line", () => {
    const { credits } = extractCredits([
      "Musikk: Carl-Andreas Næss. Tekst: Grethe Myhre Skottene",
    ])
    expect(credits.composers).toEqual(["Carl-Andreas Næss"])
    expect(credits.lyricists).toEqual(["Grethe Myhre Skottene"])
  })

  it("extracts arranger from 'Arrangert for X av Y' (target ensemble between verb and name)", () => {
    const { credits } = extractCredits([
      "Arrangert for janitsjarkorps av Idar Torskangerpoll",
    ])
    expect(credits.arrangers).toEqual(["Idar Torskangerpoll"])
  })

  it("extracts the full festtog cover credit block", () => {
    const { credits } = extractCredits([
      "DET GÅR ET FESTTOG GJENNOM LANDET!",
      "Jubileumssang for Grunnlovsjubileet 2014",
      "Musikk: Carl-Andreas Næss. Tekst: Grethe Myhre Skottene",
      "Arrangert for janitsjarkorps av Idar Torskangerpoll",
    ])
    expect(credits.composers).toEqual(["Carl-Andreas Næss"])
    expect(credits.lyricists).toEqual(["Grethe Myhre Skottene"])
    expect(credits.arrangers).toEqual(["Idar Torskangerpoll"])
  })

  it("does not match 'Music:' inside a sentence (anchor required)", () => {
    const { credits } = extractCredits(["All About Music: A Documentary"])
    expect(credits.composers).toEqual([])
  })
})

describe("extractCredits: arranged for an ensemble", () => {
  it("reads no name from 'Arr. for fleksibel korpsbesetning:'", () => {
    const { credits, matchedIndices } = extractCredits(["Arr. for fleksibel korpsbesetning:", "Idar Torskangerpoll"])
    expect(credits.arrangers).toEqual([])
    expect(matchedIndices.has(0)).toBe(true)
  })

  it("keeps the name after the ensemble", () => {
    expect(extractCredits(["Arr. for band by John Moss"]).credits.arrangers).toEqual(["John Moss"])
    expect(extractCredits(["Arr: for korps av Idar Torskangerpoll"]).credits.arrangers).toEqual(["Idar Torskangerpoll"])
  })
})

describe("extractCredits: a colon next to the name", () => {
  it.each([
    ["arr. : Roland Smeets", "Roland Smeets"],
    ["Arr.: Haakon Esplo", "Haakon Esplo"],
    ["Arr: Idar Torskangerpoll", "Idar Torskangerpoll"],
    ["Arr. John Moss", "John Moss"],
    ["Arr.: by John Moss", "John Moss"],
    ["Arr.: Rulf Lenting:", "Rulf Lenting"],
    ["Arranged by : John Moss", "John Moss"],
  ])("reads %j as the name alone", (line, name) => {
    expect(extractCredits([line]).credits.arrangers).toEqual([name])
  })

  it("reads no name from 'Arr.: for korps'", () => {
    expect(extractCredits(["Arr.: for korps"]).credits.arrangers).toEqual([])
  })

  it("drops it from a composer too", () => {
    expect(extractCredits(["Musikk av : Geir Bøhren"]).credits.composers).toEqual(["Geir Bøhren"])
  })
})
