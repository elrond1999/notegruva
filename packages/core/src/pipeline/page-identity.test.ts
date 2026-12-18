import { describe, it, expect } from "vitest"
import { pageDifference, readPageIdentity } from "./page-identity.js"

/** A page as OCR read it, top to bottom. The header text is its first lines. */
const page = (...rawLines: string[]) => readPageIdentity({ rawLines, ocrText: rawLines.slice(0, 4).join("\n") })
const difference = (a: string[], b: string[]) => pageDifference(page(...a), page(...b))

describe("readPageIdentity", () => {
  it("reads every numbered title of a page", () => {
    const { titleNumbers } = page("Part 1 in C", "5. Joy To The World", "mf", "6. Il Est Né Le Divin Enfant", "IV Another Kind of Harmony")
    expect([...titleNumbers]).toEqual(["#5", "#6", "rIV"])
  })

  it("leaves out marks in the music, dates and titles in quotes", () => {
    const { titleNumbers } = page("Trombone 1", "2. x", "1. A", "17. mai", "\"Silver Bells\"", "18 Christmas Songs")
    expect(titleNumbers.size).toBe(0)
  })

  it("reads the label line as OCR read it, with the count the parser drops", () => {
    expect(page("1 Trombone Bb", "Solenne e espressivo").label?.text).toBe("1 trombone bb")
    expect(page("Kleine Speelmuziek", "3º Trombone C").label).toMatchObject({ digits: "3", base: "# trombone c" })
  })

  it("reads the label's own line when the parser joined it with the lines under it", () => {
    expect(page("Percussion II - 2", "(4)", "(8)").label?.text).toBe("percussion ii - 2")
  })

  it("reads a label the scanner cut", () => {
    expect(page("HOLIDAY CHEER", "RITONE T.C.", "Arranged by PAUL LAVENDER").label).toMatchObject({ base: "ritone", clef: "treble" })
  })

  it("reads the flex part line, with or without a key", () => {
    expect(page("Pie Jesu", "Horn", "Superpart in F").flexPart).toBe("super part||f")
    expect(page("Part 3 in C", "Pie Jesu").flexPart).toBe("part|3|c")
    expect(page("Aspirant Solo 2 in Eb", "Altsax").flexPart).toBe("aspirant solo|2|eb")
    expect(page("IT'S BEGINNING TO LOOK", "PART 4", "F Horn").flexPart).toBe("part|4|")
  })

  it("reads no flex part on a page that prints several: a flex score or a list", () => {
    expect(page("Veni, Veni Emmanuel", "PART 1", "PART 2", "PART 3").flexPart).toBeUndefined()
  })
})

describe("pageDifference: numbered titles", () => {
  it("keeps two songs of a song book apart", () => {
    expect(difference(["Part 1 in C", "15. Still, Still, Still"], ["Part 1 in C", "6. Il Est Né Le Divin Enfant"])).toBe("numbered-titles")
  })

  it("keeps two movements with roman numerals apart", () => {
    expect(difference(["Flute", "IV Another Kind of Harmony"], ["Flute", "VI More Like a Canon"])).toBe("numbered-titles")
  })

  it("says nothing when the pages share one title: a page can hold two or three songs", () => {
    expect(difference(["Part 1 in C", "5. Joy To The World", "6. Il Est Né"], ["Part 1 in C", "6. Il Est Né", "7. Jingle Bells"])).toBeUndefined()
  })

  it("says nothing when one page read no numbered title", () => {
    expect(difference(["Part 1 in C", "15. Still, Still, Still"], ["Part 1 in C", "Andante"])).toBeUndefined()
  })
})

describe("pageDifference: part lines", () => {
  it("keeps two flex parts apart by name, number or key", () => {
    expect(difference(["Pie Jesu", "Super Part in C"], ["Pie Jesu", "Part 3 in C"])).toBe("part-lines")
    expect(difference(["Pie Jesu", "Soloist 2 in Bb"], ["Pie Jesu", "Soloist 1 in Bb"])).toBe("part-lines")
    expect(difference(["Aspirant Solo 2 in Eb", "Altsax"], ["Aspirant Solo 2 in C"])).toBe("part-lines")
  })

  it("keeps two cut labels of different instruments apart (Highlights From GREASE)", () => {
    const first = (label: string) => ["Highlights From GREASE", label, "Arranged by PAUL MURTHA", "5 Fast Rock"]
    expect(difference(first("ARITONE SAXOPHONE"), first("ENOR SAXOPHONE"))).toBe("part-lines")
    // Two scans of one page, cut a letter apart.
    expect(difference(first("ARITONE SAXOPHONE"), first("RITONE SAXOPHONE"))).toBeUndefined()
  })

  it("keeps PART 3 and PART 4 of one instrument apart", () => {
    const part = (n: number) => ["IT'S BEGINNING TO LOOK", "LIKE CHRISTMAS", `PART ${n}`, "F Horn", "Arranged by MICHAEL BROWN"]
    expect(difference(part(4), part(3))).toBe("part-lines")
    expect(difference(part(3), part(3))).toBeUndefined()
  })

  it("keeps two labels apart that differ in a number", () => {
    expect(difference(["1 Trombone Bb", "molto piu lento"], ["2 Trombone Bb", "molto piu lento"])).toBe("part-lines")
    expect(difference(["Kleine Speelmuziek", "2° Trombone C"], ["Kleine Speelmuziek", "3º Trombone C"])).toBe("part-lines")
  })

  it("keeps two labels apart that differ in a clef word", () => {
    expect(difference(["Euphonium (Baritone) TC / p. 3"], ["Euphonium (Baritone) BC / p. 3"])).toBe("part-lines")
    expect(difference(["HOLIDAY CHEER", "RITONE T.C."], ["HOLIDAY CHEER", "RITONE B.C."])).toBe("part-lines")
  })

  it("keeps two labels apart that differ in a word in brackets", () => {
    expect(difference(["Mallet Percussion (high)", "Allegro"], ["Mallet Percussion (low)", "Allegro"])).toBe("part-lines")
  })

  it("says nothing about two scans of one page", () => {
    expect(difference(["1 Trombone Bb", "molto piu lento"], ["1 Trombone Bb", "molto piu. lento"])).toBeUndefined()
    // OCR lost the number on one scan.
    expect(difference(["1 Trombone Bb"], ["l Trombone Bb"])).toBeUndefined()
    // Bar counts under the label, read in another order on the second scan.
    expect(difference(["Percussion II - 2", "(4)", "(8)"], ["Percussion II - 2", "(8)", "(4)"])).toBeUndefined()
  })

  it("says nothing when both pages print the label: a score page or an instrument list", () => {
    const list = (...order: string[]) => ["INSTRUMENTATION", ...order, "Tuba"]
    expect(difference(list("1st Trombone", "2nd Trombone"), list("2nd Trombone", "1st Trombone"))).toBeUndefined()
  })

  it("says nothing when the labels are different words", () => {
    expect(difference(["Flute 1"], ["Oboe 2"])).toBeUndefined()
  })
})
