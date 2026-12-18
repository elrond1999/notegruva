import { describe, it, expect } from "vitest"
import { readScoreLayout, staffLabelEnd } from "./score.js"
import { matchInstruments, type LineGeometry } from "./instruments.js"
import { parse } from "./parse.js"

type Line = [text: string, y: number, x: number | undefined, h: number]

/** Page 1 of the score of "Den store stjerna" as OCR read it in production
 *  (2026-11-16): "Score" top left, one staff label per staff down the left
 *  margin, music noise to the right. */
const DEN_STORE_STJERNA_SCORE: Line[] = [
  ["Score", 119, 656, 69],
  ["Svein Gund", 140, 2831, 48],
  ["Den store stjerna", 163, 1920, 100],
  ["Arr: Id", 190, 2868, 42],
  ["Moderato", 207, 959, 42],
  ["Flute", 289, 696, 49],
  ["Oboe", 449, 692, 49],
  ["Bassoon", 606, 669, 40],
  ["Clarinet in B 1", 760, 622, 38],
  ["Clarinet in Bt 2", 920, 620, 38],
  ["mf S", 998, 959, 79],
  ["Clarinet in B 3", 1079, 617, 40],
  ["Bass Clarinet", 1238, 626, 40],
  ["e", 1283, 777, 18],
  ["e", 1283, 777, 18],
  ["Alto Sax, 1", 1396, 633, 40],
  ["p Cl. 2", 1511, 2422, 84],
  ["Alto Sax. 2", 1551, 632, 40],
  ["Tenor Sax.", 1708, 631, 42],
  ["Baritone Sax.", 1864, 610, 40],
  ["Trumpet in Bt 1", 2020, 594, 40],
  ["Trumpet in B 2", 2176, 593, 38],
  ["Trumpet in Bb 3", 2334, 588, 37],
  ["Hom in F 1", 2489, 613, 38],
  ["Hom in F 2", 2648, 611, 40],
  ["Hom in F 3", 2802, 609, 38],
  ["Trombone 1", 2957, 602, 38],
  ["Trombone 2", 3115, 604, 38],
  ["Bass Trombone", 3273, 577, 40],
  ["Baritone (B.C.)", 3430, 576, 42],
  ["Tuba", 3588, 640, 43],
  ["Timpani", 3744, 615, 40],
  ["Mallets", 3899, 616, 40],
  ["Wind Chimg", 4000, 2144, 38],
  ["Percussion 1", 4055, 626, 40],
  ["ISMN 979-0-2617-0363-5", 4174, 796, 58],
]

/** A page of the flex score of "Stjernestøv" (production, 2026-11-16):
 *  labels grouped under "PART 1" … "PART 4", and one OCR box that glued a
 *  whole column of labels into a line 3865 px tall. */
const STJERNESTOV_FLEX_SCORE: Line[] = [
  ["e e", 592, 3011, 217],
  ["Eb Alto Sax 1", 704, 452, 51],
  ["PART 2", 901, 452, 57],
  ["Bb Cl/Cnt 2", 965, 446, 49],
  ["Eb Asx 2/", 1202, 424, 49],
  ["Hn 1", 1256, 385, 50],
  ["F Horn 1", 1441, 424, 49],
  ["PART 3", 1621, 472, 57],
  ["Bb Clarinet 3", 1691, 467, 49],
  ["Eb Asx 3/", 1926, 431, 49],
  ["Hn 2", 1981, 394, 57],
  [" CCI C FI/Mal./ Eb Alto Sax 1 Bb Cl/Cnt 1 PART 1 37 o • 2 2 o D e e", 2070, 711, 3865],
  ["Bb Tsx/", 2156, 410, 49],
  ["Trb, Bar 1", 2210, 442, 42],
  ["F Horn 2", 2401, 437, 42],
  ["C Trb/Bar 1", 2634, 467, 48],
  ["PART 4", 2807, 473, 57],
  ["C Trb/Bar 2 C b 0", 2889, 614, 70],
  ["Str B", 2937, 405, 49],
  ["C Basses", 3129, 441, 52],
  ["Eb Bsx/Bs", 3363, 451, 42],
  ["Bb Bcl/Trb,", 3585, 467, 49],
  ["Bar, Bb Bs", 3638, 457, 49],
  ["0  0", 3795, 1360, 40],
  ["Perc. 2", 4054, 431, 57],
]

/** The instrument list of "Theme From SPIDER-MAN" (production): Vision
 *  lines, so no horizontal position. */
const SPIDER_MAN_LIST: Line[] = [
  ["HAL LEONARD CONCERT BAND SERIES", 251, undefined, 84],
  ["Theme From SPIDER-MAN", 674, undefined, 217],
  ["Arranged by JAY BOCOOK", 1252, undefined, 73],
  ["INSTRUMENTATION", 1541, undefined, 73],
  ["1 - Conductor", 1699, undefined, 73],
  ["1 - Piccolo", 1776, undefined, 70],
  ["8 - Flute", 1854, undefined, 75],
  ["2 - Oboe", 1932, undefined, 75],
  ["2 - Bassoon", 2010, undefined, 72],
  ["4 - Bb Clarinet 1", 2088, undefined, 62],
  ["3 - Bb Trumpet 1", 2786, undefined, 75],
  ["2 - F Horn 1", 3018, undefined, 61],
  ["3 - Trombone 1", 3172, undefined, 69],
  ["4 - Tuba", 3484, undefined, 73],
]

function layoutOf(lines: Line[], pageHeight = 4300) {
  const text = lines.map((l) => l[0])
  const geometry: LineGeometry = {
    centerX: lines.map((l) => l[2]),
    centerY: lines.map((l) => l[1]),
    heights: lines.map((l) => l[3]),
  }
  const y = lines.map((l) => l[1] / pageHeight)
  const { matchedIndices } = matchInstruments(text, y, geometry)
  return readScoreLayout(text, matchedIndices, geometry, y)
}

function parseLines(lines: Line[], pageHeight = 4300) {
  return parse("", [], [], {
    text: lines.map((l) => l[0]).join("\n"),
    lineHeights: lines.map((l) => l[3]),
    lineYPositions: lines.map((l) => l[1] / pageHeight),
    geometry: {
      centerX: lines.map((l) => l[2]),
      centerY: lines.map((l) => l[1]),
      heights: lines.map((l) => l[3]),
    },
  })
}

/** An instrument list with line positions, no heading and no copy counts:
 *  one name per line, the lines packed 1.2 line heights apart. */
function packedList(): Line[] {
  const names = ["Flute", "Oboe", "Bassoon", "Clarinet 1", "Clarinet 2", "Alto Sax", "Trumpet 1", "Horn", "Trombone", "Tuba"]
  return names.map((name, i) => [name, 800 + i * 60, 300 + name.length * 10, 50])
}

describe("readScoreLayout", () => {
  it("reads the staff labels and the heading of a score's first page", () => {
    expect(layoutOf(DEN_STORE_STJERNA_SCORE)).toEqual({
      instrumentList: false,
      staffLabels: true,
      scoreHeading: true,
      partStaves: false,
      seriesSheet: false,
    })
  })

  it("reads staff labels on a flex score whose labels OCR also glued into one tall box", () => {
    expect(layoutOf(STJERNESTOV_FLEX_SCORE, 4083).staffLabels).toBe(true)
  })

  it("sees an instrument list by its heading and copy counts, also without line positions", () => {
    expect(layoutOf(SPIDER_MAN_LIST, 4958)).toEqual({
      instrumentList: true,
      staffLabels: false,
      scoreHeading: false,
      partStaves: false,
      seriesSheet: false,
    })
  })

  it("does not read a packed column of names as staff labels", () => {
    expect(layoutOf(packedList()).staffLabels).toBe(false)
  })

  it("does not count a line OCR read twice as a staff of its own", () => {
    const twice = DEN_STORE_STJERNA_SCORE.flatMap((l): Line[] => (l[2] !== undefined && l[2] < 700 ? [l, l] : [l]))
    expect(layoutOf(twice).staffLabels).toBe(true)
  })

  it("does not read prose that names instruments as staff labels", () => {
    const prose: Line[] = [
      "The trumpet carries the melody until the trombone takes it over at letter B",
      "while the flute and the oboe hold the long notes above the clarinet section",
      "and the tuba and the horn keep the pulse going all the way to the end of it",
    ].map((text, i) => [text, 1000 + i * 300, 1500, 50])
    expect(layoutOf(prose).staffLabels).toBe(false)
  })

  it("needs the score word as a line of its own near the top", () => {
    const list: Line[] = [
      ["INSTRUMENT LIST", 300, 1500, 60],
      ["1 Full Score", 500, 400, 50],
    ]
    expect(layoutOf(list).scoreHeading).toBe(false)
    const low: Line[] = [["Score", 2000, 400, 50]]
    expect(layoutOf(low).scoreHeading).toBe(false)
    const top: Line[] = [["Full Score", 200, 400, 50]]
    expect(layoutOf(top).scoreHeading).toBe(true)
  })
})

describe("staffLabelEnd", () => {
  function labelEnd(lines: Line[], pageHeight = 4300) {
    const text = lines.map((l) => l[0])
    const geometry: LineGeometry = {
      centerX: lines.map((l) => l[2]),
      centerY: lines.map((l) => l[1]),
      heights: lines.map((l) => l[3]),
    }
    const { matchedIndices } = matchInstruments(text, undefined, geometry)
    return staffLabelEnd(text, matchedIndices, geometry)
  }

  it("ends at the right edge of the widest staff label", () => {
    // "Clarinet in Bt 2" at x 620, 16 characters 38 px high: 620 + 16 * 38 * 0.2.
    const end = labelEnd(DEN_STORE_STJERNA_SCORE)
    expect(end).toBeGreaterThan(700)
    expect(end).toBeLessThan(800)
  })

  it("leaves out a column of labels OCR glued into one box", () => {
    // The glued box is centered at x 711 but runs far to the right.
    const end = labelEnd(STJERNESTOV_FLEX_SCORE, 4083)
    expect(end).toBeLessThan(900)
  })

  it("is undefined without line positions or without three names in the margin", () => {
    expect(labelEnd(SPIDER_MAN_LIST, 4958)).toBeUndefined()
    expect(labelEnd(DEN_STORE_STJERNA_SCORE.slice(0, 7))).toBeUndefined()
  })
})

describe("parse: score pages and instrument lists", () => {
  it("files a score's first page as a score", () => {
    expect(parseLines(DEN_STORE_STJERNA_SCORE).pageType).toBe("score")
  })

  it("files a flex score page as a score", () => {
    expect(parseLines(STJERNESTOV_FLEX_SCORE, 4083).pageType).toBe("score")
  })

  it("files an instrument list as an overview", () => {
    expect(parseLines(SPIDER_MAN_LIST, 4958).pageType).toBe("overview")
  })

  it("files a list with line positions and no heading as an overview", () => {
    expect(parseLines(packedList()).pageType).toBe("overview")
  })
})

describe("flex scores", () => {
  /** A page with one label per staff down the margin, `gap` pixels apart. */
  const page = (labels: string[], gap = 170): Line[] => [
    ["mf cresc.", 300, 2500, 45],
    ...labels.map((text, i): Line => [text, 400 + i * gap, 220 + text.length * 10, 50]),
  ]

  it("reads the part numbers of a later page, with music glued to them", () => {
    // Page 5 of Carol Of The Bells, 2026-11-24.
    const lines = page(["1.", "2.", "3. e", "4.", "5. e", "Pno./", "B.Gtr.", "S.Bells H1", "Dr."])
    expect(layoutOf(lines)).toMatchObject({ partStaves: true, partCount: 5 })
    const result = parseLines(lines)
    expect(result.flexPartCount).toBe(5)
    expect(result.pageType).toBe("score")
    expect(result.instruments).toEqual([])
  })

  it("reads 'N in C' and 'PART N'", () => {
    expect(layoutOf(page(["l inC", "2 in C e", "3inC", "4 in C 9", "5 in C"])).partStaves).toBe(true)
    expect(layoutOf(page(["- PART 1", "PART 2", "-PART 3", "PART4", "PART 5"])).partStaves).toBe(true)
  })

  it("does not read a list of movements as part numbers", () => {
    const movements = ["1. Vignett", "2. Nordstjernen", "3. Jos Temalaten", "4. Sangen fra Nord"]
    expect(layoutOf(page(movements)).partStaves).toBe(false)
  })

  it("asks for four parts in order, a staff apart and in one column", () => {
    expect(layoutOf(page(["1.", "2.", "3."])).partStaves).toBe(false)
    expect(layoutOf(page(["2.", "1.", "4.", "3."])).partStaves).toBe(false)
    expect(layoutOf(page(["1.", "2.", "3.", "4."], 60)).partStaves).toBe(false)
    const scattered = page(["1.", "2.", "3.", "4."]).map((l, i): Line => [l[0], l[1], (l[2] ?? 0) + (i % 2) * 320, l[3]])
    expect(layoutOf(scattered).partStaves).toBe(false)
  })

  it("leaves an instrument list that groups its names by part an overview", () => {
    const lines: Line[] = [["Instrumentation", 250, 660, 43], ...page(["Part 1", "Part 2", "Part 3", "Part 4"])]
    const names: Line[] = ["Flute", "Oboe", "Bb Clarinet 1", "Trombone 1"].map((n, i) => [n, 420 + i * 170, 1200, 50])
    expect(parseLines([...lines, ...names]).pageType).toBe("overview")
  })
})

describe("the info sheet of a flex series", () => {
  const column = (texts: string[], x: number, h = 40): Line[] => texts.map((t, i) => [t, 900 + i * 90, x, h])
  const chart = [
    ...column(["Part 1", "Part 2", "Part 3", "Part 4", "Part 5", "Part 6", "Part 7"], 300),
    ...column(["1. Flute", "2. Clarinet", "3. Alto Saxophone", "F Horn", "Trombone", "Euphonium", "Tuba"], 900),
  ]
  const flex7: Line[] = [
    ["FLEX-7", 200, 1200, 95],
    ["With these pieces 7 players can cover the parts 1-7.", 400, 1200, 45],
    ["Flex 7 - Septet Series (7 Flexible parts + Perc.)", 600, 1200, 45],
    ["Wind Band instrumentation", 750, 900, 45],
    ...chart,
  ]
  const titled = (lines: Line[]) =>
    parse(
      lines.map((l) => l[0]).join("\n"),
      lines.map((l) => l[3]),
      lines.map((l) => l[1] / 4300),
    )

  it("is an overview that names no instruments and no song", () => {
    expect(layoutOf(flex7).seriesSheet).toBe(true)
    // The number of the series, also when its chart goes on to the percussion.
    expect(layoutOf([...flex7, ["Part 8a", 1600, 300, 40]]).partCount).toBe(7)
    const result = titled(flex7)
    expect(result.pageType).toBe("overview")
    expect(result.instruments).toEqual([])
    expect(result.title).toBe("")
  })

  it("is told by its text, whatever its layout looks like", () => {
    // Two of the four sheets in production had a layout flag of a score.
    const spread = flex7.map((l): Line => [l[0], l[1] * 2, l[2], l[3]])
    expect(layoutOf(spread, 8600).partStaves).toBe(true)
    expect(parseLines(spread, 8600).pageType).toBe("overview")
  })

  it("drops a paragraph about the series that OCR read as the title", () => {
    const flex4: Line[] = [
      ["Our new issues in the Flex 4 Serie are easy to play for small groups.", 300, 1200, 200],
      ["Instrumentation", 750, 900, 45],
      ...chart.filter((l) => !/[567]$/.test(l[0])),
    ]
    expect(layoutOf(flex4).seriesSheet).toBe(true)
    expect(titled(flex4).title).toBe("")
  })

  it("keeps a song's title printed on the sheet", () => {
    expect(titled([["Evening Song", 100, 1200, 180], ...flex7]).title).toBe("Evening Song")
  })

  it("is not a list grouped by part that counts copies", () => {
    const list: Line[] = [
      ["FLEX-BAND SERIES", 200, 1200, 60],
      ["INSTRUMENTATION", 400, 1200, 60],
      ...column(["Part 1", "Part 2", "Part 3", "Part 4"], 300),
      ...column(["8 - Flute", "2 - Oboe", "4 - Bb Clarinet", "2 - F Horn"], 900),
    ]
    expect(layoutOf(list).seriesSheet).toBe(false)
    expect(parseLines(list).instruments.length).toBeGreaterThan(3)
  })

  it("is not a flex score, which has no instrumentation heading", () => {
    expect(layoutOf(flex7.filter((l) => !/instrumentation/i.test(l[0]))).seriesSheet).toBe(false)
  })
})
