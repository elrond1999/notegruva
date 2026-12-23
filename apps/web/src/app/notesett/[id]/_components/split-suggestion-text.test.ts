import { describe, expect, it } from "vitest"
import { splitSuggestionText } from "./split-suggestion-text"

describe("splitSuggestionText", () => {
  it("names two songs, and a piece with no title", () => {
    const text = splitSuggestionText([{ title: "Loch Lomond", pageCount: 14 }, { title: "", pageCount: 1 }])
    expect(text.heading).toBe("Dette settet ser ut til å inneholde 2 stykker")
    expect(text.body).toMatch(/^«Loch Lomond» \(14 sider\), uten lesbar tittel \(1 side\)\. Det største stykket beholder/)
  })

  it("names the editions of one song, and says that the ordinary one stays", () => {
    const text = splitSuggestionText([
      { title: "Loch Lomond", pageCount: 25, edition: "ordinary" },
      { title: "Loch Lomond", pageCount: 30, edition: "flex" },
      { title: "Loch Lomond", pageCount: 24, edition: "third" },
    ])
    expect(text.heading).toBe("Dette settet ser ut til å inneholde 3 utgaver av samme stykke")
    expect(text.body).toBe(
      "Vanlige stemmer (25 sider), stemmer med nummer, som «Part 1 in Bb» (30 sider), sider som kan være en utgave til (24 sider). De vanlige stemmene beholder dette notesettet, resten får egne notesett, og alle analyseres på nytt.",
    )
  })
})
