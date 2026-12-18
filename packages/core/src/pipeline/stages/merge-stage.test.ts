import { describe, it, expect } from "vitest"
import type { PageType, ParseResult } from "@notegruva/parser"
import { clearHeaderTitle, executeMergeStage, pieceTitles, voteTitleFromPages } from "./merge-stage.js"

function page(title: string, pageType: PageType | null = "instrument"): ParseResult {
  return {
    title,
    credits: { composers: [], lyricists: [], arrangers: [], recordingArtists: [] },
    instruments: [],
    confidence: { title: title ? 0.8 : 0, credits: 0, instruments: 0, overall: 0.5 },
    pageType,
    raw: title,
  }
}

describe("clearHeaderTitle", () => {
  it("returns the title most pages print when they clearly agree", () => {
    expect(clearHeaderTitle(["Theme From SPIDER-MAN", "", "Theme From SPIDER-MAN", "Swing 3", "Theme From SPIDER-MAN"]))
      .toBe("Theme From SPIDER-MAN")
  })

  it("does not count variants of the winning title as rivals", () => {
    // A Christmas Suite (Kjos): some part pages print the series name too.
    const titles = [
      ...Array<string>(4).fill("A CHRISTMAS SUITE"),
      ...Array<string>(3).fill("LEARNING CONCEPTS-A CHRISTMAS SUITE"),
      "Christmas Eve Canon",
    ]
    expect(clearHeaderTitle(titles)).toBe("A CHRISTMAS SUITE")
  })

  it("needs at least three pages", () => {
    expect(clearHeaderTitle(["Loch Lomond", "Loch Lomond"])).toBe("")
  })

  it("is not clear when another piece has more than half the winner's votes", () => {
    expect(clearHeaderTitle(["Song A", "Song A", "Song A", "Other Song", "Other Song"])).toBe("")
  })
})

describe("executeMergeStage title", () => {
  it("prefers a clear header vote over the cover", () => {
    const out = executeMergeStage({
      parseResults: [page("KJOS CONCERT BAND", "cover"), page("A Christmas Suite"), page("A Christmas Suite"), page("A Christmas Suite")],
    })
    expect(out.merged.title).toBe("A Christmas Suite")
    expect(out.titleSource).toBe("headers")
  })

  it("uses the cover when the header vote is weak", () => {
    const out = executeMergeStage({ parseResults: [page("Loch Lomond", "cover"), page("mp mp"), page("Lock Lomand")] })
    expect(out.merged.title).toBe("Loch Lomond")
    expect(out.titleSource).toBe("cover")
  })

  it("uses a part title when the cover read a credit and opus number", () => {
    const out = executeMergeStage({
      parseResults: [page("6 Arthur NEY, 3 op.26", "cover"), page("Valdresmarsj")],
    })
    expect(out.merged.title).toBe("Valdresmarsj")
    expect(out.titleSource).toBe("vote")
  })

  it("falls back to the weak vote with no cover or overview", () => {
    const out = executeMergeStage({ parseResults: [page("Loch Lomond"), page("")] })
    expect(out.merged.title).toBe("Loch Lomond")
    expect(out.titleSource).toBe("vote")
  })
})

describe("a number written in front of the title", () => {
  // Set 51GBbI5eD30FSGACdKHTv (2026-12-03): the band's archive number, written by hand.
  const pages = [
    ...Array<string>(14).fill("239 SNOW WHITE FANTASY"),
    ...Array<string>(4).fill("SNOW WHITE FANTASY"),
    "239 SNOW WHITE FANTASY / - / 3",
    "C. PAUL HERFURTH",
  ]

  it("is dropped when pages also read the title without it", () => {
    expect(clearHeaderTitle(pages)).toBe("SNOW WHITE FANTASY")
    expect(voteTitleFromPages(pages)).toBe("SNOW WHITE FANTASY")
  })

  it("stays when one page at most reads the title without it", () => {
    const printed = [...Array<string>(10).fill("18 Christmas Songs"), "Christmas Songs"]
    expect(clearHeaderTitle(printed)).toBe("18 Christmas Songs")
    expect(voteTitleFromPages(printed)).toBe("18 Christmas Songs")
  })
})

describe("voteTitleFromPages", () => {
  it("picks the title most part pages print", () => {
    // In The Bleak Midwinter (SFTP batch, no cover): a few pages parse the
    // "Trad." credit as their title.
    const titles = [
      "In The Bleak Midwinter",
      "Trad.",
      "In The Bleak Midwinter",
      "Trad.",
      "In The Bleak Midwinter",
    ]
    expect(voteTitleFromPages(titles)).toBe("In The Bleak Midwinter")
  })

  it("counts OCR casing variants as one vote and shows the most common spelling", () => {
    const titles = ["IN THE BLEAK MIDWINTER", "In The Bleak Midwinter", "Other Song", "In the Bleak Midwinter!", "In The Bleak Midwinter"]
    expect(voteTitleFromPages(titles)).toBe("In The Bleak Midwinter")
  })

  it("ignores empty titles and notation words", () => {
    expect(voteTitleFromPages(["", "mf", "rit.", "Fine", "Loch Lomond"])).toBe("Loch Lomond")
  })

  it("lets the earliest page win a tie", () => {
    expect(voteTitleFromPages(["Song A", "Song B"])).toBe("Song A")
  })

  it("returns an empty string when no page has a usable title", () => {
    expect(voteTitleFromPages(["", "  ", "pp"])).toBe("")
  })
})

describe("movement titles in the title vote", () => {
  const book = [
    "18 Christmas Songs",
    "17. We Wish You A Merry Christmas",
    "17. We Wish You A Merry Christmas",
    "9. Kling",
    "18 Christmas Songs",
    "17. We Wish You A Merry Christmas",
    "17. We Wish You A Merry Christmas",
    "18 Christmas Songs",
  ]

  it("leaves a book's songs out when a page reads the book's name", () => {
    expect(pieceTitles(book)).toEqual(["18 Christmas Songs", "18 Christmas Songs", "18 Christmas Songs"])
    expect(clearHeaderTitle(pieceTitles(book))).toBe("18 Christmas Songs")
  })

  it("lets the movements vote when the pages read nothing else", () => {
    const pages = ["4. Sangen fra Nord", "", "4. Sangen fra Nord", "rit.", "4. Sangen fra Nord"]
    expect(clearHeaderTitle(pieceTitles(pages))).toBe("4. Sangen fra Nord")
  })
})
