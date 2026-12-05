import { describe, expect, it } from "vitest"
import { matchesSearch, noteSetSearchText } from "./note-set-search"

const loch = noteSetSearchText({
  title: "Loch Lomond",
  composer: null,
  lyricist: null,
  arranger: ["Ralph Ford"],
  recordingArtist: null,
})

describe("matchesSearch", () => {
  it("matches the title and the people, in any case", () => {
    expect(matchesSearch(loch, "loch")).toBe(true)
    expect(matchesSearch(loch, "FORD")).toBe(true)
  })

  it("needs every word, in any order", () => {
    expect(matchesSearch(loch, "ford lomond")).toBe(true)
    expect(matchesSearch(loch, "ford tuba")).toBe(false)
  })

  it("treats an empty query as a match", () => {
    expect(matchesSearch(loch, "  ")).toBe(true)
  })

  it("ignores accents and Norwegian letters", () => {
    const set = noteSetSearchText({
      title: "Ønskediktet",
      composer: ["Bjørn Åsmund Sæther"],
      lyricist: null,
      arranger: null,
      recordingArtist: ["Céline"],
    })
    expect(matchesSearch(set, "onske")).toBe(true)
    expect(matchesSearch(set, "ønske")).toBe(true)
    expect(matchesSearch(set, "asmund saether")).toBe(true)
    expect(matchesSearch(set, "celine")).toBe(true)
  })
})
