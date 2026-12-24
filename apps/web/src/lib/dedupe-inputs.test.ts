import { describe, it, expect } from "vitest"
import { buildDedupeInputs, entersDedupe, preferCleanStageCopies, preferWholeStageCopies, scorePageBoxes, type DedupeExtract, type DedupePage, type OcrLineRead } from "@/lib/dedupe-inputs"

const page = (id: string, over: Partial<DedupePage> = {}): DedupePage => ({
  id,
  duplicateOfId: null,
  ignoredByHand: false,
  approvedAtMs: null,
  cut: false,
  placedByHand: false,
  sortOrder: 0,
  ...over,
})

const TEXT: DedupeExtract = { ocrText: "Theme From SPIDER-MAN", imageHash: "00ff00ff00ff00ff" }
const order = (pages: DedupePage[], extracts: Record<string, DedupeExtract> = {}) =>
  buildDedupeInputs(pages, (id) => extracts[id] ?? TEXT).map((i) => i.fileId)

describe("entersDedupe", () => {
  it("takes a page with header text, and one with only an image hash", () => {
    expect(entersDedupe({ ocrText: "Trumpet 2", imageHash: "00ff" })).toBe(true)
    // The label of a part page is often only in the unfiltered lines.
    expect(entersDedupe({ ocrText: "", imageHash: "00ff", rawLines: [{ text: "OBOE" }] })).toBe(true)
  })

  it("leaves out a page with nothing to compare", () => {
    expect(entersDedupe(undefined)).toBe(false)
    expect(entersDedupe({ ocrText: "" })).toBe(false)
    expect(entersDedupe({})).toBe(false)
  })
})

describe("buildDedupeInputs", () => {
  it("reads the instrument of a page with no header text from its unfiltered lines", () => {
    const inputs = buildDedupeInputs([page("a")], () => ({
      ocrText: "",
      imageHash: "00ff00ff00ff00ff",
      rawLines: [{ text: "Theme From SPIDER-MAN" }, { text: "OBOE" }],
    }))
    expect(inputs).toMatchObject([{ fileId: "a", ocrText: "", imageHash: "00ff00ff00ff00ff" }])
    expect(inputs[0].instruments?.map((i) => i.name)).toEqual(["oboe"])
  })

  it("passes every line of the page, which the stage reads numbered titles and part lines from", () => {
    const inputs = buildDedupeInputs([page("a"), page("b")], (id) =>
      id === "a"
        ? { ocrText: "Part 1 in C", imageHash: "00ff00ff00ff00ff", rawLines: [{ text: "Part 1 in C" }, { text: "11. O Holy Night", centerY: 40, height: 12 }] }
        : TEXT,
    )
    expect(inputs.find((i) => i.fileId === "a")?.rawLines).toEqual(["Part 1 in C", "11. O Holy Night"])
    expect(inputs.find((i) => i.fileId === "b")?.rawLines).toBeUndefined()
  })

  it("leaves out a copy whose link the reset kept, and a page with no extract result", () => {
    expect(buildDedupeInputs([page("a"), page("b", { duplicateOfId: "a" })], () => TEXT).map((i) => i.fileId)).toEqual(["a"])
    expect(buildDedupeInputs([page("a")], () => undefined)).toEqual([])
  })

  it("puts an approved version first and a page a member ignored last", () => {
    expect(order([page("a", { ignoredByHand: true }), page("b"), page("c", { approvedAtMs: 5 })])).toEqual(["c", "b", "a"])
  })

  it("puts a version a member picked right after an approved one, the latest pick first", () => {
    const picked = [page("a"), page("b", { pickedAtMs: 5 }), page("c", { pickedAtMs: 9, cut: true })]
    expect(order(picked)).toEqual(["c", "b", "a"])
    expect(order([...picked, page("d", { approvedAtMs: 1 })])).toEqual(["d", "c", "b", "a"])
    expect(order([page("a"), page("b", { pickedAtMs: 5, ignoredByHand: true })])).toEqual(["a", "b"])
  })

  it("puts a copy that reads an instrument before one that reads none, then a whole copy before a cut one", () => {
    const reads = { ocrText: "", imageHash: "00ff", rawLines: [{ text: "OBOE" }] }
    const readsNone = { ocrText: "", imageHash: "00ff", rawLines: [{ text: "E" }] }
    expect(order([page("a"), page("b")], { a: readsNone, b: reads })).toEqual(["b", "a"])
    expect(order([page("a", { cut: true }), page("b")], { a: reads, b: reads })).toEqual(["b", "a"])
    // A cut copy that kept its label still beats a whole copy that lost it.
    expect(order([page("a"), page("b", { cut: true })], { a: readsNone, b: reads })).toEqual(["b", "a"])
  })

  it("keeps the copy a person placed in use over an otherwise equal one, whichever id sorts first", () => {
    expect(order([page("a"), page("b", { placedByHand: true })])).toEqual(["b", "a"])
    expect(order([page("a", { placedByHand: true }), page("b")])).toEqual(["a", "b"])
    // Not over a whole copy when the placed one is cut: that page hands its
    // voice over to the whole copy (run-dedupe.ts).
    expect(order([page("a"), page("b", { placedByHand: true, cut: true })])).toEqual(["a", "b"])
  })

  it("keeps the earliest scan in use between copies that are otherwise equal", () => {
    expect(order([page("a", { sortOrder: 7201 }), page("b", { sortOrder: 101 })])).toEqual(["b", "a"])
    // Not over a copy a person placed.
    expect(order([page("a", { sortOrder: 7201, placedByHand: true }), page("b", { sortOrder: 101 })])).toEqual(["a", "b"])
  })

  it("falls back to the id, so a re-run gives the same order", () => {
    expect(order([page("b"), page("a"), page("c")])).toEqual(["a", "b", "c"])
  })
})

describe("scorePageBoxes", () => {
  // The first page of a full score as OCR reads it: "Score" and the title at
  // the top, one staff label a staff apart down the left margin, a few
  // markings in the music.
  const SCORE_LINES: OcrLineRead[] = [
    { text: "Score", centerX: 656, centerY: 119, height: 69 },
    { text: "Den store stjerna", centerX: 1920, centerY: 163, height: 100 },
    ...["Flute", "Oboe", "Bassoon", "Clarinet in Bb 1", "Trumpet in Bb 1", "Horn in F", "Trombone", "Tuba"].map(
      (text, i): OcrLineRead => ({ text, centerX: 640, centerY: 300 + i * 160, height: 40 }),
    ),
    { text: "mf", centerX: 1500, centerY: 340, height: 40 },
    { text: "Solo", centerX: 2200, centerY: 950, height: 40 },
  ]
  const score: DedupeExtract = { ocrText: "Score\nDen store stjerna", imageHash: "00ff00ff00ff00ff", rawLines: SCORE_LINES, pageHeight: 4300 }

  it("gives the boxes of a page the parser reads as a page of the full score", () => {
    expect(scorePageBoxes("a", score)).toHaveLength(SCORE_LINES.length)
    expect(buildDedupeInputs([page("a")], () => score)[0].scoreBoxes).toHaveLength(SCORE_LINES.length)
  })

  it("gives none for a part page, an instrument list, or a page read before positions were stored", () => {
    const part: DedupeExtract = { ocrText: "", rawLines: [{ text: "OBOE", centerX: 300, centerY: 200, height: 50 }], pageHeight: 4300 }
    expect(scorePageBoxes("part", part)).toBeUndefined()
    expect(buildDedupeInputs([page("part")], () => ({ ...part, imageHash: "00ff" }))[0]).not.toHaveProperty("scoreBoxes")

    const list: DedupeExtract = {
      ocrText: "",
      rawLines: ["INSTRUMENTATION", "1 - Conductor", "8 - Flute", "2 - Oboe", "4 - Bb Clarinet 1", "3 - Bb Trumpet 1", "4 - Tuba"].map(
        (text, i) => ({ text, centerX: 1200, centerY: 1500 + i * 80, height: 70 }),
      ),
      pageHeight: 4958,
    }
    expect(scorePageBoxes("list", list)).toBeUndefined()

    const noPositions: DedupeExtract = { ...score, rawLines: SCORE_LINES.map(({ text }) => ({ text })) }
    expect(scorePageBoxes("old", noPositions)).toBeUndefined()
  })

  it("follows a category a person set by hand over what the parser reads", () => {
    const part: DedupeExtract = { ocrText: "", imageHash: "00ff", rawLines: [{ text: "OBOE", centerX: 300, centerY: 200, height: 50 }] }
    expect(buildDedupeInputs([page("a", { categoryByHand: "score" })], () => part)[0].scoreBoxes).toHaveLength(1)
    expect(buildDedupeInputs([page("b", { categoryByHand: "instrument" })], () => score)[0]).not.toHaveProperty("scoreBoxes")
    expect(buildDedupeInputs([page("c", { categoryByHand: null })], () => score)[0]).not.toHaveProperty("scoreBoxes")
  })
})

it("uses focus before upload order, after manual choices and scan completeness", () => {
  const soft = page("soft")
  const clear = page("clear", { sortOrder: 1 })
  const extracts = { soft: { ...TEXT, softStaffLines: true }, clear: { ...TEXT, softStaffLines: false } }
  expect(order([soft, clear], extracts)).toEqual(["clear", "soft"])
  expect(order([{ ...soft, placedByHand: true }, clear], extracts)[0]).toBe("soft")
  expect(order([{ ...soft, approvedAtMs: 10 }, clear], extracts)[0]).toBe("soft")
  expect(order([soft, { ...clear, cut: true }], extracts)[0]).toBe("soft")
  expect(order([soft, clear])[0]).toBe("soft")
})

describe("preferWholeStageCopies", () => {
  // Two scans of one page; the earlier is a photocopy cut on the left.
  const clipped: DedupeExtract = {
    ...TEXT,
    rawLines: ["ighlights From GREASE", "ENOR SAXOPHONE", "Arranged by PAUL MURTH", "hlights from Grease - 1"].map((text) => ({ text })),
  }
  const whole: DedupeExtract = {
    ...TEXT,
    rawLines: ["Highlights From GREASE", "B TENOR SAXOPHONE", "Arranged by PAUL MURTHA", "Highlights from Grease - 1"].map((text) => ({ text })),
  }
  const extracts: Record<string, DedupeExtract> = { cut: clipped, whole }
  const run = (pages: DedupePage[], keep: (id: string) => boolean = () => false) => {
    const inputs = buildDedupeInputs(pages, (id) => extracts[id])
    return preferWholeStageCopies([{ fileId: "whole", duplicateOfId: "cut" }], pages, inputs, (id) => extracts[id], keep)
  }

  it("puts the whole copy in use and says which clipped copy it replaced", () => {
    const { duplicates, replaced } = run([page("cut", { sortOrder: 1 }), page("whole", { sortOrder: 2 })])
    expect(duplicates).toEqual([{ fileId: "cut", duplicateOfId: "whole" }])
    expect(replaced).toEqual(new Map([["whole", "cut"]]))
  })

  it("never overrules an approval, a pick, a scanner cut or a person's mark", () => {
    expect(run([page("cut", { approvedAtMs: 5 }), page("whole")]).replaced.size).toBe(0)
    expect(run([page("cut", { pickedAtMs: 5 }), page("whole")]).replaced.size).toBe(0)
    expect(run([page("cut"), page("whole", { cut: true })]).replaced.size).toBe(0)
    expect(run([page("cut"), page("whole")], (id) => id === "cut").replaced.size).toBe(0)
  })
})

describe("preferCleanStageCopies", () => {
  const lines = (texts: string[]): DedupeExtract => ({ ...TEXT, rawLines: texts.map((text) => ({ text })) })
  const whole = lines(["Highlights From GREASE", "B TENOR SAXOPHONE", "Arranged by PAUL MURTHA", "Highlights from Grease - 1"])
  const clipped = lines(["ighlights From GREASE", "ENOR SAXOPHONE", "Arranged by PAUL MURTH", "hlights from Grease - 1"])
  const run = (pages: DedupePage[], extracts: Record<string, DedupeExtract> = { marked: whole, clean: whole }) => {
    const inputs = buildDedupeInputs(pages, (id) => extracts[id])
    return preferCleanStageCopies([{ fileId: "clean", duplicateOfId: "marked" }], pages, inputs, (id) => extracts[id], () => false)
  }

  it("puts the clean copy in use and says which written-on copy it replaced", () => {
    const { duplicates, replaced } = run([page("marked", { sortOrder: 1, pencil: 661 }), page("clean", { sortOrder: 2, pencil: 0 })])
    expect(duplicates).toEqual([{ fileId: "marked", duplicateOfId: "clean" }])
    expect(replaced).toEqual(new Map([["clean", "marked"]]))
  })

  it("never overrules an approval, a scanner cut or clipped text, and skips pages not measured", () => {
    expect(run([page("marked", { pencil: 661, approvedAtMs: 5 }), page("clean", { pencil: 0 })]).replaced.size).toBe(0)
    expect(run([page("marked", { pencil: 661, pickedAtMs: 5 }), page("clean", { pencil: 0 })]).replaced.size).toBe(0)
    expect(run([page("marked", { pencil: 661 }), page("clean", { pencil: 0, cut: true })]).replaced.size).toBe(0)
    expect(run([page("marked", { pencil: 661 }), page("clean", { pencil: 0 })], { marked: whole, clean: clipped }).replaced.size).toBe(0)
    expect(run([page("marked", { pencil: 661 }), page("clean", { pencil: null })]).replaced.size).toBe(0)
  })
})
