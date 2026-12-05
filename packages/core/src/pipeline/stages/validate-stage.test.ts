import { describe, it, expect } from "vitest"
import { executeValidateStage } from "./validate-stage.js"
import type { ValidateFileInput } from "./validate-stage.js"
import type { ParseResult } from "@notegruva/parser"

function makeParseResult(overrides: Partial<ParseResult> = {}): ParseResult {
  return {
    title: "",
    credits: { composers: [], lyricists: [], arrangers: [], recordingArtists: [] },
    instruments: [],
    confidence: { overall: 0, title: 0, credits: 0, instruments: 0 },
    pageType: null,
    raw: "",
    ...overrides,
  }
}

function makeFile(
  fileId: string,
  instruments: { name: string; key?: string; voice: number }[],
  opts: { raw?: string; isDuplicate?: boolean } = {},
): ValidateFileInput {
  return {
    fileId,
    isDuplicate: opts.isDuplicate ?? false,
    parseResult: makeParseResult({
      instruments: instruments.map((i) => ({ name: i.name, key: i.key ?? "", voice: i.voice, raw: `${i.name} ${i.key ?? ""} ${i.voice}`.trim() })),
      raw: opts.raw ?? "",
    }),
  }
}

describe("executeValidateStage", () => {
  it("returns empty checklist for no files", () => {
    const result = executeValidateStage({ files: [] })
    expect(result.checklist.scoreIdentified.passed).toBe(false)
    expect(result.checklist.partsComplete.passed).toBe(false)
  })

  it("identifies the score as the page with the most instruments", () => {
    const score = makeFile("score-1", [
      { name: "trumpet", voice: 1 },
      { name: "trumpet", voice: 2 },
      { name: "trombone", voice: 1 },
      { name: "flute", voice: 1 },
      { name: "clarinet", voice: 1 },
    ])
    const part1 = makeFile("part-1", [{ name: "trumpet", voice: 1 }])
    const part2 = makeFile("part-2", [{ name: "trumpet", voice: 2 }])
    const part3 = makeFile("part-3", [{ name: "trombone", voice: 1 }])
    const part4 = makeFile("part-4", [{ name: "flute", voice: 1 }])
    const part5 = makeFile("part-5", [{ name: "clarinet", voice: 1 }])

    const result = executeValidateStage({
      files: [score, part1, part2, part3, part4, part5],
    })

    expect(result.checklist.scoreIdentified.passed).toBe(true)
    expect(result.checklist.scoreIdentified.fileId).toBe("score-1")
    // 5 distinct instrument entries: trumpet 1, trumpet 2, trombone 1, flute 1, clarinet 1
    expect(result.checklist.scoreIdentified.instrumentCount).toBe(5)
  })

  it("boosts score confidence when 'Full Score' appears in text", () => {
    const scoreWithKeyword = makeFile(
      "score-kw",
      [
        { name: "trumpet", voice: 1 },
        { name: "trombone", voice: 1 },
        { name: "flute", voice: 1 },
      ],
      { raw: "Full Score\nSong Title\nBy Composer" },
    )
    const anotherPage = makeFile("other", [
      { name: "trumpet", voice: 1 },
      { name: "trombone", voice: 1 },
      { name: "flute", voice: 1 },
    ])

    const result = executeValidateStage({
      files: [scoreWithKeyword, anotherPage],
    })

    // Both have same instrument count, but keyword should tip the balance
    expect(result.checklist.scoreIdentified.fileId).toBe("score-kw")
  })

  it("detects missing parts", () => {
    const score = makeFile("score-1", [
      { name: "trumpet", voice: 1 },
      { name: "trumpet", voice: 2 },
      { name: "trombone", voice: 1 },
      { name: "flute", voice: 1 },
    ])
    const part1 = makeFile("part-1", [{ name: "trumpet", voice: 1 }])
    const part2 = makeFile("part-2", [{ name: "trombone", voice: 1 }])
    // flute and trumpet 2 are missing

    const result = executeValidateStage({
      files: [score, part1, part2],
    })

    expect(result.checklist.partsComplete.passed).toBe(false)
    expect(result.checklist.partsComplete.missing).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "trumpet", voice: 2 }),
        expect.objectContaining({ name: "flute", voice: 1 }),
      ]),
    )
    expect(result.checklist.partsComplete.missing).toHaveLength(2)
  })

  it("passes completeness when all parts are present", () => {
    const score = makeFile("score-1", [
      { name: "trumpet", voice: 1 },
      { name: "trombone", voice: 1 },
      { name: "flute", voice: 1 },
    ])
    const part1 = makeFile("part-1", [{ name: "trumpet", voice: 1 }])
    const part2 = makeFile("part-2", [{ name: "trombone", voice: 1 }])
    const part3 = makeFile("part-3", [{ name: "flute", voice: 1 }])

    const result = executeValidateStage({
      files: [score, part1, part2, part3],
    })

    expect(result.checklist.partsComplete.passed).toBe(true)
    expect(result.checklist.partsComplete.missing).toHaveLength(0)
  })

  it("excludes duplicate files from consideration", () => {
    const score = makeFile("score-1", [
      { name: "trumpet", voice: 1 },
      { name: "trombone", voice: 1 },
      { name: "flute", voice: 1 },
    ])
    // This duplicate should be ignored — even though it has instruments
    const dupScore = makeFile(
      "dup-score",
      [
        { name: "trumpet", voice: 1 },
        { name: "trombone", voice: 1 },
        { name: "flute", voice: 1 },
        { name: "clarinet", voice: 1 },
        { name: "tuba", voice: 1 },
        { name: "horn", voice: 1 },
      ],
      { isDuplicate: true },
    )
    const part1 = makeFile("part-1", [{ name: "trumpet", voice: 1 }])
    const part2 = makeFile("part-2", [{ name: "trombone", voice: 1 }])
    const part3 = makeFile("part-3", [{ name: "flute", voice: 1 }])

    const result = executeValidateStage({
      files: [score, dupScore, part1, part2, part3],
    })

    // Should pick score-1 (not the duplicate with more instruments)
    expect(result.checklist.scoreIdentified.fileId).toBe("score-1")
    expect(result.checklist.partsComplete.passed).toBe(true)
  })

  it("fails score identification when no page has 3+ instruments", () => {
    const part1 = makeFile("part-1", [{ name: "trumpet", voice: 1 }])
    const part2 = makeFile("part-2", [{ name: "trombone", voice: 1 }])

    const result = executeValidateStage({
      files: [part1, part2],
    })

    expect(result.checklist.scoreIdentified.passed).toBe(false)
    expect(result.checklist.scoreIdentified.fileId).toBeNull()
    // Can't check completeness without a score
    expect(result.checklist.partsComplete.passed).toBe(false)
  })

  it("recognizes 'Partitur' as a score keyword", () => {
    const score = makeFile(
      "partitur",
      [
        { name: "trumpet", voice: 1 },
        { name: "trombone", voice: 1 },
        { name: "flute", voice: 1 },
      ],
      { raw: "Partitur\nMarsjen\nArr. Hansen" },
    )
    const other = makeFile("other", [
      { name: "trumpet", voice: 1 },
      { name: "trombone", voice: 1 },
      { name: "flute", voice: 1 },
    ])

    const result = executeValidateStage({
      files: [score, other],
    })

    expect(result.checklist.scoreIdentified.fileId).toBe("partitur")
  })

  it("treats instruments with different keys as distinct", () => {
    const score = makeFile("score-1", [
      { name: "trumpet", key: "Bb", voice: 1 },
      { name: "trumpet", key: "Bb", voice: 2 },
      { name: "trumpet", key: "C", voice: 1 },
      { name: "trombone", voice: 1 },
    ])
    // Only Bb trumpets present, C trumpet missing
    const part1 = makeFile("part-1", [{ name: "trumpet", key: "Bb", voice: 1 }])
    const part2 = makeFile("part-2", [{ name: "trumpet", key: "Bb", voice: 2 }])
    const part3 = makeFile("part-3", [{ name: "trombone", voice: 1 }])

    const result = executeValidateStage({
      files: [score, part1, part2, part3],
    })

    expect(result.checklist.partsComplete.passed).toBe(false)
    expect(result.checklist.partsComplete.missing).toHaveLength(1)
    expect(result.checklist.partsComplete.missing[0]).toEqual(
      expect.objectContaining({ name: "trumpet", key: "C", voice: 1 }),
    )
  })

  it("passes when all keyed instruments are present", () => {
    const score = makeFile("score-1", [
      { name: "clarinet", key: "Bb", voice: 1 },
      { name: "clarinet", key: "Eb", voice: 1 },
      { name: "horn", key: "F", voice: 1 },
    ])
    const part1 = makeFile("part-1", [{ name: "clarinet", key: "Bb", voice: 1 }])
    const part2 = makeFile("part-2", [{ name: "clarinet", key: "Eb", voice: 1 }])
    const part3 = makeFile("part-3", [{ name: "horn", key: "F", voice: 1 }])

    const result = executeValidateStage({
      files: [score, part1, part2, part3],
    })

    expect(result.checklist.partsComplete.passed).toBe(true)
    expect(result.checklist.partsComplete.missing).toHaveLength(0)
  })
})
