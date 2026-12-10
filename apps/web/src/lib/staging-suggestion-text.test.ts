import { describe, expect, it } from "vitest"
import { pagesText, suggestionBannerTitle, suggestionReasonText } from "./staging-suggestion-text.js"

describe("suggestionReasonText", () => {
  it("names a catalog number", () => {
    expect(suggestionReasonText([{ kind: "catalog", catalog: "BDM00030" }])).toBe("samme katalognummer BDM00030")
  })

  it("names a store's order number", () => {
    expect(suggestionReasonText([{ kind: "order", order: "000049457" }])).toBe("samme ordrenummer 000049457")
  })

  it("names the titles read, in quotes", () => {
    expect(suggestionReasonText([{ kind: "title", title: "Loch Lomond" }])).toBe("samme tittel «Loch Lomond»")
  })

  it("says the music is the same, with nothing to name", () => {
    expect(suggestionReasonText([{ kind: "music" }])).toBe("samme musikk")
    expect(suggestionReasonText([{ kind: "title", title: "Loch Lomond" }, { kind: "music" }])).toBe(
      "samme tittel «Loch Lomond» og samme musikk",
    )
  })

  it("names both kinds, catalog numbers first", () => {
    expect(
      suggestionReasonText([
        { kind: "catalog", catalog: "BDM00030" },
        { kind: "title", title: "Loch Lomond" },
        { kind: "title", title: "Mambo" },
      ]),
    ).toBe("samme katalognummer BDM00030 og samme tittel «Loch Lomond», «Mambo»")
  })
})

describe("counts", () => {
  it("says one page or several", () => {
    expect(pagesText(1)).toBe("1 side")
    expect(pagesText(4)).toBe("4 sider")
    expect(suggestionBannerTitle(1)).toBe("1 usortert side kan høre til her")
    expect(suggestionBannerTitle(12)).toBe("12 usorterte sider kan høre til her")
  })
})
