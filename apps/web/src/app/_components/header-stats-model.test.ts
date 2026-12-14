import { describe, expect, it } from "vitest"
import {
  factAriaLabel,
  formatDistance,
  formatDuration,
  formatHeight,
  formatWeight,
  headerFacts,
  nextFactIndex,
} from "./header-stats-model"

/** nb-NO groups thousands with a no-break space; compare with plain spaces. */
const plain = (s: string) => s.replace(/[  ]/g, " ")

describe("headerFacts", () => {
  it("has nothing to show for an org with no pages and nothing published", () => {
    expect(headerFacts({ published: 0, pages: 0 })).toEqual([])
  })

  it("starts with the published count, then the pages and the paper facts", () => {
    const facts = headerFacts({ published: 12, pages: 1432 })
    expect(facts.map((f) => f.id)).toEqual(["published", "pages", "saved", "weight", "stack", "length"])
    expect(facts.map((f) => `${plain(f.value)} ${f.label}`)).toEqual([
      "12 publisert",
      "1 432 sider skannet",
      "1 uke og 1 dag spart",
      "7,2 kg papir",
      "14 cm høy bunke",
      "425 m på rekke",
    ])
  })

  it("leaves the published count out until a set is published", () => {
    const facts = headerFacts({ published: 0, pages: 40 })
    expect(facts.map((f) => f.id)).toEqual(["pages", "saved", "weight", "stack", "length"])
  })

  it("says one page in the singular", () => {
    expect(headerFacts({ published: 0, pages: 1 })[0]?.label).toBe("side skannet")
  })

  it("says the time saved is an estimate at 2 minutes a page", () => {
    const saved = headerFacts({ published: 0, pages: 7174 }).find((f) => f.id === "saved")
    expect(plain(saved?.value ?? "")).toBe("1 måned og 2 uker")
    expect(saved?.detail).toMatch(/^Et anslag: .*2 minutter/)
    expect(plain(saved?.detail ?? "")).toContain("Til sammen 239 timer")
  })

  it("gives no hour total while the time saved is already in hours", () => {
    const saved = headerFacts({ published: 0, pages: 100 }).find((f) => f.id === "saved")
    expect(saved?.value).toBe("3,3 timer")
    expect(saved?.detail).not.toContain("Til sammen")
  })

  it("gives every fact a detail line for the overview", () => {
    for (const fact of headerFacts({ published: 3, pages: 300 })) {
      expect(fact.detail.length).toBeGreaterThan(10)
    }
  })
})

describe("units", () => {
  it("gives time in minutes under an hour, then hours", () => {
    expect(plain(formatDuration(2))).toBe("2 min")
    expect(plain(formatDuration(58))).toBe("58 min")
    expect(plain(formatDuration(90))).toBe("1,5 timer")
    expect(plain(formatDuration(7 * 60))).toBe("7,0 timer")
  })

  it("counts longer times in whole working years, months, weeks and days", () => {
    expect(plain(formatDuration(7.5 * 60))).toBe("1 dag")
    expect(plain(formatDuration(30 * 60))).toBe("4 dager")
    // 4 days and 4.5 hours: the hours are dropped
    expect(plain(formatDuration(34.5 * 60))).toBe("4 dager")
    expect(plain(formatDuration(37.5 * 60))).toBe("1 uke")
    expect(plain(formatDuration(48 * 60))).toBe("1 uke og 1 dag")
    // 239 hours: 162.5 for the month, 75 for two weeks, 1.5 left over
    expect(plain(formatDuration(14_348))).toBe("1 måned og 2 uker")
    expect(plain(formatDuration((162.5 + 37.5 + 15) * 60))).toBe("1 måned, 1 uke og 2 dager")
    expect(plain(formatDuration(1950 * 60))).toBe("1 år")
    expect(plain(formatDuration((1950 + 5 * 162.5 + 4 * 7.5) * 60))).toBe("1 år, 5 måneder og 4 dager")
  })

  it("weighs in grams below a kilo, then kilos", () => {
    expect(formatWeight(200)).toBe("200 g")
    expect(formatWeight(1000)).toBe("1,0 kg")
    expect(formatWeight(7160)).toBe("7,2 kg")
    expect(formatWeight(52_400)).toBe("52 kg")
  })

  it("measures a height in mm, cm and m", () => {
    expect(formatHeight(4)).toBe("4 mm")
    expect(formatHeight(14)).toBe("1,4 cm")
    expect(formatHeight(143)).toBe("14 cm")
    expect(formatHeight(1250)).toBe("1,3 m")
  })

  it("measures a distance in metres, then kilometres", () => {
    expect(formatDistance(425.3)).toBe("425 m")
    expect(formatDistance(1485)).toBe("1,5 km")
  })
})

describe("nextFactIndex", () => {
  it("walks through the facts and wraps around", () => {
    expect(nextFactIndex(0, 5)).toBe(1)
    expect(nextFactIndex(4, 5)).toBe(0)
  })

  it("stays put with one fact or none", () => {
    expect(nextFactIndex(0, 1)).toBe(0)
    expect(nextFactIndex(3, 0)).toBe(0)
  })
})

describe("factAriaLabel", () => {
  it("reads the fact and says the button opens the overview", () => {
    const [fact] = headerFacts({ published: 12, pages: 0 })
    expect(fact && factAriaLabel(fact)).toBe("12 publisert. Vis alle tallene")
  })
})
