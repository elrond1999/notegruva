import { describe, expect, it } from "vitest"
import { nameSide, printedNameMark } from "./printed-name"

const line = (text: string, centerY: number, centerX: number) => ({ text, height: 40, centerY, centerX })

/** Page 1 of a clarinet part, as OCR places its header lines. */
const header = [
  line("Theme From SPIDER-MAN", 250, 1200),
  line("Bb CLARINET 2", 330, 420),
  line("Written by ROBERT J. HARRIS", 320, 1950),
  line("Driving", 420, 520),
]
const extract = (lines: unknown[], more: Record<string, unknown> = {}) => ({
  ocrText: "",
  lines,
  rawLines: lines,
  pageHeight: 3300,
  pageWidth: 2400,
  ...more,
})
const clarinet2 = { name: "clarinet", key: "Bb", voice: 2 }
const trumpet1 = { name: "trumpet", key: "Bb", voice: 1 }

describe("printedNameMark", () => {
  it("points at the line that names the page's voice", () => {
    const mark = printedNameMark({ extract: extract(header), voice: clarinet2, category: "instrument" })
    expect(mark).toEqual({ yFrac: 0.1, xByHeight: 420 / 3300 })
    expect(mark && nameSide(mark, 2400 / 3300)).toBe("left")
  })

  it("takes the line with the page's voice number when two lines name the instrument", () => {
    const lines = [line("1st Bb Clarinet", 300, 400), line("2nd Bb Clarinet", 1700, 400)]
    expect(printedNameMark({ extract: extract(lines), voice: clarinet2 })?.yFrac).toBeCloseTo(1700 / 3300)
    expect(printedNameMark({ extract: extract(lines), voice: { ...clarinet2, voice: 1 } })?.yFrac).toBeCloseTo(300 / 3300)
  })

  it("takes the instrument's line when the voice number was not read", () => {
    const lines = [line("Some Title", 200, 1200), line("Bb Clarinet", 330, 420)]
    expect(printedNameMark({ extract: extract(lines), voice: clarinet2 })?.yFrac).toBeCloseTo(0.1)
  })

  it("says right for a name on the right side of the page as drawn", () => {
    const lines = [line("Some Title", 200, 1200), line("Bb CLARINET 2", 330, 2050)]
    const mark = printedNameMark({ extract: extract(lines), voice: clarinet2 })
    expect(mark && nameSide(mark, 2400 / 3300)).toBe("right")
  })

  it("goes by the image's shape, not by how far right OCR read text", () => {
    // OCR read text on the left half only, so its `pageWidth` is half the page.
    const lines = [line("Bb CLARINET 2", 330, 800)]
    const mark = printedNameMark({ extract: extract(lines, { pageWidth: 1100 }), voice: clarinet2 })
    expect(mark && nameSide(mark, 2400 / 3300)).toBe("left")
  })

  it("points at the name the page prints when it is filed under another voice", () => {
    const mark = printedNameMark({ extract: extract(header), voice: trumpet1 })
    expect(mark?.yFrac).toBeCloseTo(0.1)
  })

  it("points at the name near the top of a page with no voice", () => {
    expect(printedNameMark({ extract: extract(header), voice: null })?.yFrac).toBeCloseTo(0.1)
  })

  it("does not take another part's name from down in the music", () => {
    const lines = [line("Some Title", 200, 1200), line("Bb Clarinet", 1800, 420)]
    expect(printedNameMark({ extract: extract(lines), voice: null })).toBeNull()
    expect(printedNameMark({ extract: extract(lines), voice: trumpet1 })).toBeNull()
  })

  it("finds a shared part by any of its instruments", () => {
    const lines = [line("Some Title", 200, 1200), line("Trombones / Baritone BC / Bassoon", 330, 600)]
    const voice = { name: "trombone+baritone+bassoon", key: "", voice: 1, label: "Trombones / Baritone BC / Bassoon" }
    expect(printedNameMark({ extract: extract(lines), voice })?.yFrac).toBeCloseTo(0.1)
  })

  it("finds a hand-made voice by its label", () => {
    // A name the parser does not know: only the label says which line it is.
    const lines = [line("Some Title", 200, 1200), line("LYDTEKNIKER - NOTATER", 330, 420)]
    const voice = { name: "lydtekniker notater", key: "", voice: 1, label: "Lydtekniker: notater" }
    expect(printedNameMark({ extract: extract(lines), voice })?.yFrac).toBeCloseTo(0.1)
    expect(printedNameMark({ extract: extract(lines), voice: { ...voice, label: "Lysmester" } })).toBeNull()
  })

  it("looks among the raw lines when the filtered ones do not have the name", () => {
    const ex = { ...extract([line("Some Title", 200, 1200)]), rawLines: [...header] }
    expect(printedNameMark({ extract: ex, voice: clarinet2 })?.yFrac).toBeCloseTo(0.1)
  })

  it("takes no stand-in name from the raw lines", () => {
    // A title that names an instrument, kept out of the filtered lines.
    const ex = { ...extract([line("Some Title", 200, 1200)]), rawLines: [line("Trumpet Voluntary", 250, 1200)] }
    expect(printedNameMark({ extract: ex, voice: clarinet2 })).toBeNull()
  })

  it("gives no mark for lines with no real place (the vision fallback)", () => {
    const lines = header.map(({ centerX: _x, ...rest }) => rest)
    expect(printedNameMark({ extract: extract(lines), voice: clarinet2 })).toBeNull()
  })

  it("gives no mark on a cover or an overview", () => {
    expect(printedNameMark({ extract: extract(header), voice: null, category: "cover" })).toBeNull()
    expect(printedNameMark({ extract: extract(header), voice: null, category: "overview" })).toBeNull()
  })

  it("gives no mark without a page height or without an extract", () => {
    expect(printedNameMark({ extract: extract(header, { pageHeight: 0 }), voice: clarinet2 })).toBeNull()
    expect(printedNameMark({ extract: null, voice: clarinet2 })).toBeNull()
  })

  it("gives no mark when no line names an instrument", () => {
    expect(printedNameMark({ extract: extract([line("Some Title", 200, 1200), line("Driving", 420, 520)]), voice: clarinet2 })).toBeNull()
  })
})
