import { describe, expect, it } from "vitest"
import {
  barNumberHint,
  DASHED_CATALOG_SHAPE,
  footerFingerprints,
  hasCopyrightFooter,
  footerPageNumber,
  marginPageNumber,
} from "./footer.js"

const H = 4200
const at = (text: string, fraction: number) => ({ text, centerY: fraction * H })

describe("footerFingerprints", () => {
  it("reads catalog numbers and copyright lines in the footer", () => {
    // Real footer lines of "The Great Locomotive Chase" (2026-10-29).
    const fps = footerFingerprints([at("© 2000 BELWIN-MILLS PUBLISHING CORP.", 0.97), at("BDM00030", 0.99)], H)
    expect(fps.sort()).toEqual(["c:2000 belwinmill", "cat:BDM00030"])
  })

  it("folds digit misreads and a space or dash after the prefix", () => {
    expect(footerFingerprints([at("BDM0OO3O", 0.99)], H)).toEqual(["cat:BDM00030"])
    expect(footerFingerprints([at("CB-1234", 0.99)], H)).toEqual(["cat:CB1234"])
    expect(footerFingerprints([at("Copyright 1994 by Rye Songs", 0.98)], H)).toEqual(["c:1994 ryesongs"])
  })

  it("ignores lines above the footer and store order numbers", () => {
    expect(footerFingerprints([at("BDM00030", 0.5), at("992000", 0.24)], H)).toEqual([])
    expect(footerFingerprints([at("Order 5779807 | 3 copies purchased by Jane Doe", 0.99)], H)).toEqual([])
  })

  it("does not read a publisher's address as a catalog number", () => {
    // Real footer lines (2026-11-16): the same on every piece of the publisher.
    expect(footerFingerprints([at("P.O. BOX 13819 MILWAUKEE, WI 53213", 0.98)], H)).toEqual([])
    expect(footerFingerprints([at("OSKALOOSA, IA 52577", 0.98)], H)).toEqual([])
    expect(footerFingerprints([at("CH-3963 Crans-Montana (Switzerland)", 0.98)], H)).toEqual([])
    // A catalog number beside it still counts, and so does a longer number
    // after a state's letters.
    expect(footerFingerprints([at("EMR 40049 CH-3963 Crans-Montana", 0.98)], H)).toEqual(["cat:EMR40049"])
    expect(footerFingerprints([at("WI 532130", 0.98)], H)).toEqual(["cat:WI532130"])
  })

  it("reads a dashed catalog number anywhere on the page", () => {
    // Real lines of *Goddess of Fire* (C. L. Barnhouse, 2026-11-17): under
    // the title of a part, and on the cover's price line.
    expect(footerFingerprints([at("012-3564-00", 0.15)], H)).toEqual(["cat:012-3564-00"])
    expect(
      footerFingerprints([at("Complete Band with Full Conductor Score $0.00 Catalog No. 012-3564-00", 0.35)], H),
    ).toEqual(["cat:012-3564-00"])
    expect(footerFingerprints([at("015-2l89-0O", 0.12)], H)).toEqual(["cat:015-2189-00"])
  })

  it("leaves other dashed numbers alone", () => {
    // A Dutch footer OCR misreads into many numbers, an ISMN, a phone
    // number, a year range.
    expect(footerFingerprints([at("03-1132-07", 0.5)], H)).toEqual([])
    expect(footerFingerprints([at("ISMN 979-0-2617-0175-4", 0.5)], H)).toEqual([])
    expect(footerFingerprints([at("641-673-8397", 0.5)], H)).toEqual([])
    expect(footerFingerprints([at("Commissioned for the 2005-2006 season", 0.5)], H)).toEqual([])
    expect(footerFingerprints([at("1012-3564-00", 0.5), at("012-3564-001", 0.5)], H)).toEqual([])
  })

  it("loads every line with a dashed catalog number through DASHED_CATALOG_SHAPE", () => {
    // The database prefilter must never drop a line the rule would read.
    const shape = new RegExp(DASHED_CATALOG_SHAPE)
    for (const text of ["012-3564-00", "Catalog No. 012-3564-00 $0.00", "015-2l89-0O", "012–3564–00"]) {
      expect(footerFingerprints([at(text, 0.15)], H)).toHaveLength(1)
      expect(shape.test(text)).toBe(true)
    }
  })

  it("returns nothing without a page height", () => {
    expect(footerFingerprints([at("BDM00030", 0.99)], 0)).toEqual([])
  })
})

describe("footerPageNumber", () => {
  it("reads the page number of a running footer", () => {
    // Real footer lines of Hal Leonard parts (2026-11-11).
    expect(footerPageNumber([at("Themes from Jurassic Park - 2", 0.99)], H)).toBe(2)
    expect(footerPageNumber([at("Theme From Spider-Man - 1", 0.99)], H)).toBe(1)
    expect(footerPageNumber([at(" From Snider-Man - 1", 0.99)], H)).toBe(1)
    expect(footerPageNumber([at("All I Want for Christmas is You – 3", 0.98)], H)).toBe(3)
  })

  it("gives no number for a first page's copyright lines, an ISMN or a catalog number", () => {
    expect(
      footerPageNumber(
        [
          at("Copyright © 1993 U.P.G. MUSIC PUBLISHING", 0.96),
          at("All Rights Reserved Used by Permission", 0.99),
          at("ISMN 979-0-2617-0359-8", 0.98),
          at("ISMN 979-0-2617-0359 - 8", 0.98),
          at("BDM00030", 0.99),
          at("WB81", 0.99),
          at("140 p cresc. poco a poco 141", 0.9),
        ],
        H,
      ),
    ).toBeUndefined()
  })

  it("reads a one-word title", () => {
    expect(footerPageNumber([at("Jupiter - 2", 0.99)], H)).toBe(2)
    expect(footerPageNumber([at("JUPITER – 3", 0.98)], H)).toBe(3)
  })

  it("does not read a marking in the last staff as a page number", () => {
    // The footer band also holds the last staff on a tightly cropped page.
    expect(
      footerPageNumber(
        [at("cresc. - 3", 0.94), at("Solo - 2", 0.9), at("f - 2", 0.95), at("poco a poco - 2", 0.93)],
        H,
      ),
    ).toBeUndefined()
  })

  it("ignores the same shape above the footer", () => {
    expect(footerPageNumber([at("Bb Tuba T. C. - 2", 0.04), at("Jurassic Park - 2", 0.5)], H)).toBeUndefined()
  })

  it("gives no number when two footer lines disagree, a number out of range, or no page height", () => {
    expect(footerPageNumber([at("Jurassic Park - 2", 0.98), at("Jurassic Park - 3", 0.99)], H)).toBeUndefined()
    expect(footerPageNumber([at("Jurassic Park - 2", 0.98), at("Jurassic Park - 2", 0.99)], H)).toBe(2)
    expect(footerPageNumber([at("Jurassic Park - 0", 0.99)], H)).toBeUndefined()
    expect(footerPageNumber([at("Jurassic Park - 45", 0.99)], H)).toBeUndefined()
    expect(footerPageNumber([at("Jurassic Park - 2", 4100)], 0)).toBeUndefined()
  })
})

describe("marginPageNumber", () => {
  it("reads a number standing alone in the top or bottom margin", () => {
    expect(marginPageNumber([at("2", 0.98)], H)).toBe(2)
    expect(marginPageNumber([at("- 3 -", 0.97)], H)).toBe(3)
    expect(marginPageNumber([at("2", 0.03)], H)).toBe(2)
  })

  it("leaves numbers in the music alone", () => {
    // A triplet read as "-3" in the last staff of a Spider-Man part (2026-11-12).
    expect(marginPageNumber([at("-3", 0.895), at("-3", 0.97), at("8", 0.5), at("12", 0.98)], H)).toBeUndefined()
  })

  it("gives no number when two margin numbers disagree or the page height is unknown", () => {
    expect(marginPageNumber([at("2", 0.02), at("3", 0.98)], H)).toBeUndefined()
    expect(marginPageNumber([at("2", 4100)], 0)).toBeUndefined()
  })
})

describe("barNumberHint", () => {
  it("rises from page to page of one part", () => {
    // Numbers OCR read on Clarinet 1 of "Themes from Jurassic Park": page 1, then page 2.
    const first = barNumberHint([at("24 4", 0.16), at("6 6", 0.71), at("42 Majestically", 0.75)], H)
    const second = barNumberHint([at("8 1 b0", 0.1), at("86 Moderately", 0.34), at("8 102", 0.73)], H)
    expect(first).toBe(33)
    expect(second).toBe(94)
  })

  it("skips rest counts, the header, the footer, metronome marks and parts of words", () => {
    expect(
      barNumberHint(
        [
          at("8", 0.3),
          at("J=120", 0.3),
          at("Bb CLARINET 12", 0.04),
          at("Copyright © 1993 U.P.G.", 0.97),
          at("WB81 4.50", 0.5),
          at("1993", 0.5),
        ],
        H,
      ),
    ).toBeUndefined()
  })

  it("gives nothing without a page height", () => {
    expect(barNumberHint([at("42", 2000)], 0)).toBeUndefined()
  })

  it("leaves out a tempo mark, with or without a space after the =", () => {
    // OCR loses the note sign of "♩ = 92" and often reads the space.
    for (const tempo of ["= 92", "=92", "Andante = 84", ". = 116", "=   100"]) {
      expect(barNumberHint([at(tempo, 0.3)], H)).toBeUndefined()
    }
    // A song page of "18 Christmas Songs": the tempo is the only number.
    expect(barNumberHint([at("Moderato = 108", 0.2), at("8", 0.5)], H)).toBeUndefined()
    // A bar number beside a tempo mark still counts.
    expect(barNumberHint([at("= 116", 0.2), at("17", 0.5), at("33", 0.7)], H)).toBe(25)
  })
})

describe("hasCopyrightFooter", () => {
  it("finds a copyright line in the footer only", () => {
    expect(hasCopyrightFooter([at("Copyright © 1993 U.P.G. MUSIC PUBLISHING", 0.96)], H)).toBe(true)
    expect(hasCopyrightFooter([at("All Rights Reserved Used by Permission", 0.99)], H)).toBe(true)
    expect(hasCopyrightFooter([at("Themes from Jurassic Park - 2", 0.99)], H)).toBe(false)
    expect(hasCopyrightFooter([at("© 1993", 0.5)], H)).toBe(false)
    expect(hasCopyrightFooter([at("© 1993", 4100)], 0)).toBe(false)
  })
})
